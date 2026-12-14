/**
 * Routes publiques d'invitation et de réinitialisation (docs/SECURITE.md §2). Les jetons invalides, expirés,
 * utilisés ou révoqués répondent tous 404 (aucune distinction) et comptent dans la limitation par IP.
 * L'acceptation ouvre une session, restreinte tant qu'une 2FA reste à configurer (obligatoire pour les admins ;
 * pour un `user`, seulement s'il n'a encore aucun moyen de connexion — passkey seule à créer). Phase 10 : une
 * invitation d'amorçage crée (ou réclame) le compte **superadmin** s'il n'en existe aucun actif. Le consentement
 * (CGU, données de santé) est demandé ensuite (`needs_consent`).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { InvitationPreview, MeResponse, ResetAcceptResponse, ResetPreview } from '../../../shared/types';
import { run, transaction } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { accessEmailMatches, accessEmailMismatch } from '../plugins/access';
import { revokeUserSessions, startSession } from '../plugins/auth';
import { audit } from '../services/audit';
import { recordAuthFailure, removeSecondFactors, throwIfLimited } from '../services/authFlow';
import {
  findValidInvitation,
  findValidReset,
  invitationPreview,
  resetPreview,
  type InvitationRow,
} from '../services/invitations';
import { passwordPolicyError } from '../services/passwords';
import { revokeAllShortcutTokens } from '../services/shortcutTokens';
import { fromLocaleTag, signupTimeZone } from '../services/preferences';
import {
  activateIfReady,
  activeSuperadminCount,
  buildMe,
  createUser,
  displayNameSchema,
  getUserByUsername,
  getUserRow,
  type NewUser,
  needsSecondFactorSetup,
  usernameSchema,
} from '../services/users';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const tokenSchema = z.string().regex(TOKEN_RE, 'Lien invalide.');
const tokenParams = z.object({ token: z.string().max(100) }).strict();
const passwordField = z.string().max(1024).optional();

const acceptInvitationSchema = z
  .object({
    token: tokenSchema,
    username: usernameSchema,
    display_name: displayNameSchema,
    password: passwordField,
    // Préférences initiales (phase 12), comme à l'inscription : langue + pays, fuseau du navigateur (inconnu → défaut).
    locale: z
      .string()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Langue invalide (ex. fr-CH).')
      .optional(),
    timezone: z.string({ error: 'Fuseau horaire : texte attendu.' }).max(64, 'Fuseau horaire invalide.').optional(),
    // Thème et confort choisis avant la création du compte (phase 13), comme la langue.
    theme: z.enum(['auto', 'light', 'dark'], { error: 'Thème invalide.' }).optional(),
    comfort: z.boolean({ error: 'Mode « grand confort » : booléen attendu.' }).optional(),
  })
  .strict();
const acceptResetSchema = z.object({ token: tokenSchema, password: passwordField }).strict();

const invalidInvitation = () => notFound('Invitation invalide, expirée ou déjà utilisée.');
const invalidReset = () => notFound('Lien de réinitialisation invalide, expiré ou déjà utilisé.');
const usernameTaken = () => new AppError(409, 'CONFLICT', 'Ce nom d’utilisateur est déjà pris.');

function checkPassword(password: string | undefined, username: string): void {
  if (password === undefined) return;
  const error = passwordPolicyError(password, username);
  if (error) throw badRequest(error);
}

export async function invitationRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const tokenKey = (ip: string) => ({ kind: 'token' as const, ip });

  // ───────────── Invitations ─────────────

  app.get('/api/invitations/:token', async (request, reply): Promise<InvitationPreview> => {
    const { token } = tokenParams.parse(request.params);
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const row = TOKEN_RE.test(token) ? findValidInvitation(db, app.deps.now(), token) : undefined;
    if (!row) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidInvitation();
    }
    return invitationPreview(db, row);
  });

  app.post('/api/invitations/accept', async (request, reply): Promise<MeResponse> => {
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const body = acceptInvitationSchema.parse(request.body ?? {});
    const now = app.deps.now();
    const inv = findValidInvitation(db, now, body.token);
    if (!inv) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidInvitation();
    }
    checkPassword(body.password, body.username);
    const existing = getUserByUsername(db, body.username);
    if (existing && existing.id !== inv.claims_user_id) throw usernameTaken();
    if (!accessEmailMatches(app, request, inv.access_email)) {
      accessEmailMismatch(app, request, inv.claims_user_id);
      throw new AppError(403, 'ACCESS_DENIED', 'Cette invitation n’est pas associée à votre identité Cloudflare Access.');
    }
    const passwordHash = body.password === undefined ? null : await app.deps.passwords.hash(body.password);
    const iso = app.deps.now().toISOString();
    let userId: number;
    try {
      const preferences = {
        ...fromLocaleTag(body.locale),
        timezone: signupTimeZone(body.timezone) ?? app.deps.config.tz,
        theme: body.theme,
        comfort: body.comfort,
      };
      userId = transaction(db, () => acceptInvitation(inv, body.username, body.display_name, passwordHash, iso, preferences));
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && /UNIQUE/.test(err.message)) throw usernameTaken();
      throw err;
    }
    audit(db, app.deps.now(), {
      event: 'invitation_accepted',
      userId,
      actorId: inv.created_by,
      ip: request.clientIp,
      details: { role: inv.role, claims: inv.claims_user_id !== null },
    });
    const restricted = needsSecondFactorSetup(db, getUserRow(db, userId)!);
    const sessionId = startSession(app, request, reply, { userId, authMethod: 'invitation', restricted, reauth: !restricted });
    return buildMe(app.deps, userId, sessionId);
  });

  /** Consomme l'invitation et crée (ou réclame) le compte, dans une transaction. */
  function acceptInvitation(
    inv: InvitationRow,
    username: string,
    displayName: string,
    passwordHash: string | null,
    iso: string,
    preferences: NonNullable<NewUser['preferences']>,
  ): number {
    const used = run(
      db,
      'UPDATE invitations SET used_at = ? WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?',
      iso,
      inv.id,
      iso,
    );
    if (used.changes !== 1) throw invalidInvitation();
    // Amorçage d'une installation sans super admin actif : le compte créé (ou réclamé) devient super admin.
    const role = inv.bootstrap === 1 && inv.role === 'admin' && activeSuperadminCount(db) === 0 ? 'superadmin' : inv.role;
    let userId: number;
    if (inv.claims_user_id !== null) {
      // Amorçage : le compte n° 1 (données existantes) est réclamé tant qu'il est en attente.
      const claimed = run(
        db,
        `UPDATE users SET username = ?, display_name = ?, password_hash = ?, role = ?, access_email = ?, updated_at = ?
          WHERE id = ? AND status = 'pending'`,
        username,
        displayName,
        passwordHash,
        role,
        inv.access_email,
        iso,
        inv.claims_user_id,
      );
      if (claimed.changes !== 1) throw invalidInvitation();
      userId = inv.claims_user_id;
      revokeUserSessions(db, userId);
    } else {
      userId = createUser(
        db,
        {
          username,
          display_name: displayName,
          role,
          status: 'pending',
          password_hash: passwordHash,
          access_email: inv.access_email,
          preferences,
        },
        iso,
      );
    }
    run(db, 'UPDATE invitations SET used_by = ? WHERE id = ?', userId, inv.id);
    activateIfReady(db, userId, iso);
    return userId;
  }

  // ───────────── Réinitialisations ─────────────

  app.get('/api/reset/:token', async (request, reply): Promise<ResetPreview> => {
    const { token } = tokenParams.parse(request.params);
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const row = TOKEN_RE.test(token) ? findValidReset(db, app.deps.now(), token) : undefined;
    if (!row) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidReset();
    }
    return resetPreview(db, row);
  });

  app.post('/api/reset/accept', async (request, reply): Promise<ResetAcceptResponse> => {
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const body = acceptResetSchema.parse(request.body ?? {});
    const reset = findValidReset(db, app.deps.now(), body.token);
    if (!reset) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidReset();
    }
    const user = getUserRow(db, reset.user_id)!;
    const keeps2fa = reset.remove_2fa !== 1;
    // 2FA conservée : le lien ne sert qu'à définir un nouveau mot de passe (aucune session n'est ouverte).
    if (keeps2fa && body.password === undefined) throw badRequest('Choisissez un nouveau mot de passe.');
    checkPassword(body.password, user.username);
    if (!accessEmailMatches(app, request, user.access_email)) {
      accessEmailMismatch(app, request, user.id);
      throw new AppError(403, 'ACCESS_DENIED', 'Ce compte n’est pas associé à votre identité Cloudflare Access.');
    }
    const passwordHash = body.password === undefined ? null : await app.deps.passwords.hash(body.password);
    const iso = app.deps.now().toISOString();
    transaction(db, () => {
      const used = run(db, 'UPDATE reset_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL', iso, reset.id);
      if (used.changes !== 1) throw invalidReset();
      if (passwordHash) run(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', passwordHash, iso, user.id);
      if (reset.remove_2fa === 1) removeSecondFactors(app, user.id);
      revokeUserSessions(db, user.id);
      // Reprise du compte : les jetons des Raccourcis sont révoqués comme les sessions.
      revokeAllShortcutTokens(db, user.id, iso);
      const after = getUserRow(db, user.id)!;
      if (needsSecondFactorSetup(db, after) && after.status === 'active') {
        run(db, "UPDATE users SET status = 'pending', updated_at = ? WHERE id = ?", iso, user.id);
      }
    });
    audit(db, app.deps.now(), {
      event: 'user_reset',
      userId: user.id,
      ip: request.clientIp,
      details: { step: 'accepted', remove_2fa: reset.remove_2fa === 1, changed: passwordHash !== null ? 'password' : 'none' },
    });
    // 2FA conservée : aucune session ; l'utilisateur se connecte ensuite avec son nouveau mot de passe ET sa 2FA
    // existante (passkey, TOTP ou code de secours). Le lien seul ne doit jamais suffire à contourner la 2FA.
    if (keeps2fa) return { status: 'password_reset' };
    // 2FA retirée : session restreinte (configuration d'une nouvelle 2FA obligatoire avant tout accès).
    const restricted = needsSecondFactorSetup(db, getUserRow(db, user.id)!);
    const sessionId = startSession(app, request, reply, { userId: user.id, authMethod: 'reset', restricted, reauth: false });
    return buildMe(app.deps, user.id, sessionId);
  });
}
