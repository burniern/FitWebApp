/**
 * Mon compte (docs/SECURITE.md §2–3) : profil, mot de passe, TOTP, passkeys, codes de secours, sessions, journal,
 * export, suppression. Actions sensibles : réauthentification de moins de 10 minutes (403 REAUTH_REQUIRED), sauf
 * la configuration de la première 2FA depuis une session restreinte. Ressource d'autrui → 404.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type {
  AuditEntry,
  AuthUser,
  MeResponse,
  PasskeyInfo,
  PasskeyOptionsResponse,
  PasskeyRegisteredResponse,
  RecoveryCodesResponse,
  SessionInfo,
  TotpSetupResponse,
  UserPreferences,
} from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import {
  clearSessionCookie,
  currentUser,
  deleteSession,
  listSessions,
  requireRecentReauth,
  revokeUserSessions,
  rotateSession,
} from '../plugins/auth';
import { exportAccount } from '../services/accountExport';
import { canonicalEmail, emailSchema, isDisposableEmail } from '../services/emailAddress';
import { emailChangeMail, signupExistingMail } from '../services/emailTemplates';
import { TOKEN_HOURS, createEmailToken, tokensSince, verifyEmailUrl } from '../services/emailTokens';
import { dispatch, recipientFor } from '../services/mailDelivery';
import { emailsEnabled } from '../services/mailer';
import { audit, detachAuditUser, listAudit } from '../services/audit';
import { canStillLogIn, decryptTotp, encryptTotp, recordAuthFailure, throwIfLimited } from '../services/authFlow';
import { base32Decode } from '../services/crypto';
import { passwordPolicyError } from '../services/passwords';
import { getPreferences, preferencesUpdateSchema, savePreferences } from '../services/preferences';
import { regenerateRecoveryCodes } from '../services/recoveryCodes';
import { revokeAllShortcutTokens } from '../services/shortcutTokens';
import { generateTotpSecret, otpauthUri, verifyTotp } from '../services/totp';
import {
  DISPLAY_NAME_RE,
  activateIfReady,
  activeAdminCount,
  activeSuperadminCount,
  buildMe,
  displayNameSchema,
  getUserRow,
  hasSecondFactor,
  toAuthUser,
  type UserRow,
} from '../services/users';
import { listPasskeys, registrationOptions, toPasskeyInfo, verifyRegistration, type PasskeyRow } from '../services/webauthn';

/** Durée de validité d'un secret TOTP en cours de configuration. */
const TOTP_PENDING_MS = 15 * 60 * 1000;

const emptySchema = z.object({}).strict();
const accountUpdateSchema = z.object({ display_name: displayNameSchema }).strict();
const passwordChangeSchema = z
  .object({ current_password: z.string().max(1024).optional(), new_password: z.string().max(1024) })
  .strict();
const totpEnableSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Le code doit comporter 6 chiffres.') }).strict();
const passkeyNameSchema = z
  .string()
  .trim()
  .regex(DISPLAY_NAME_RE, 'Nom de passkey invalide : 1 à 40 caractères (lettres, chiffres, espaces et - _ . \').');
const passkeyVerifySchema = z
  .object({
    flow: z.string().min(1).max(100),
    response: z.record(z.string(), z.unknown()),
    name: passkeyNameSchema.optional(),
  })
  .strict();
const passkeyRenameSchema = z.object({ name: passkeyNameSchema }).strict();
const consentSchema = z
  .object({
    legal_version: z.string().max(32),
    consent_health_data: z.boolean({ error: 'Consentement au traitement des données de santé : booléen attendu.' }),
  })
  .strict();
const emailChangeSchema = z.object({ email: emailSchema }).strict();
/** Demandes de changement d'adresse par heure et par compte. */
const EMAIL_CHANGES_PER_HOUR = 3;
const idParams = z.object({ id: z.string().min(1).max(512) }).strict();
export const auditQuerySchema = z
  .object({
    before: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
  })
  .strict();

const lastMethod = () =>
  new AppError(409, 'CONFLICT', 'Impossible : c’est votre dernière méthode de double authentification. Ajoutez-en une autre d’abord.');

export async function accountRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const me = (request: FastifyRequest): UserRow => getUserRow(db, currentUser(request).id)!;
  const nowIso = () => app.deps.now().toISOString();

  /**
   * Session restreinte d'un compte encore sans 2FA : configuration de la 1re 2FA sans réauthentification.
   * Sinon (session pleine, ou 2FA déjà configurée depuis une autre session) : mode sensible exigé.
   */
  const requireSetupAllowed = (request: FastifyRequest) => {
    if (currentUser(request).restricted && !hasSecondFactor(db, me(request))) return;
    requireRecentReauth(app, request);
  };

  /**
   * Après l'ajout d'une méthode 2FA : compte activé ; session restreinte → session pleine (rotation du jeton) ;
   * codes de secours générés si c'était la première méthode.
   */
  const afterSecondFactorAdded = (request: FastifyRequest, reply: FastifyReply, userId: number, first: boolean): string[] | null => {
    activateIfReady(db, userId, nowIso());
    // Les autres sessions restreintes du compte (ouvertes sans 2FA) sont révoquées.
    run(db, 'DELETE FROM auth_sessions WHERE user_id = ? AND restricted = 1 AND id <> ?', userId, request.sessionId ?? '');
    if (currentUser(request).restricted) rotateSession(app, request, reply, { unrestrict: true, reauth: true });
    if (!first) return null;
    return regenerateRecoveryCodes(db, app.deps.config.encryptionKey, userId, nowIso());
  };

  // ───────────── Profil ─────────────

  app.get('/api/account', async (request): Promise<AuthUser> => toAuthUser(db, me(request)));

  app.put('/api/account', async (request): Promise<AuthUser> => {
    const body = accountUpdateSchema.parse(request.body ?? {});
    const user = me(request);
    run(db, 'UPDATE users SET display_name = ?, updated_at = ? WHERE id = ?', body.display_name, nowIso(), user.id);
    return toAuthUser(db, getUserRow(db, user.id)!);
  });

  // ───────────── Préférences (phase 12) ─────────────

  app.get('/api/account/preferences', async (request): Promise<UserPreferences> =>
    getPreferences(db, currentUser(request).id, app.deps.config.tz),
  );

  /** Mise à jour partielle : seuls les champs fournis changent ; renvoie les préférences complètes. */
  app.put('/api/account/preferences', async (request): Promise<UserPreferences> => {
    const patch = preferencesUpdateSchema.parse(request.body ?? {});
    const userId = currentUser(request).id;
    const next: UserPreferences = { ...getPreferences(db, userId, app.deps.config.tz), ...patch };
    savePreferences(db, userId, next, nowIso());
    return getPreferences(db, userId, app.deps.config.tz);
  });

  // ───────────── Consentement (phase 10) ─────────────

  app.post('/api/account/consent', async (request): Promise<MeResponse> => {
    const body = consentSchema.parse(request.body ?? {});
    const legal = app.deps.config.legalVersion;
    if (body.legal_version !== legal) {
      throw new AppError(409, 'CONFLICT', 'Les conditions ont été mises à jour entre-temps : rechargez la page et relisez-les.');
    }
    if (!body.consent_health_data) {
      throw badRequest('Votre consentement au traitement de vos données de santé est nécessaire pour utiliser FitWebApp.');
    }
    const user = me(request);
    const iso = nowIso();
    run(
      db,
      'UPDATE users SET consent_version = ?, consent_at = ?, health_consent_at = ?, updated_at = ? WHERE id = ?',
      legal,
      iso,
      iso,
      iso,
      user.id,
    );
    audit(db, app.deps.now(), { event: 'consent_accepted', userId: user.id, ip: request.clientIp, details: { version: legal } });
    return buildMe(app.deps, user.id, request.sessionId);
  });

  // ───────────── Adresse e-mail (phase 10) ─────────────

  /**
   * Changement (ou ajout, pour les comptes historiques sans adresse) : réauthentification, lien de confirmation
   * envoyé à la nouvelle adresse ; l'adresse ne change qu'après confirmation. Adresse déjà utilisée : même réponse
   * (204), le titulaire est prévenu. Mode « e-mails désactivés » : adresse enregistrée directement (non vérifiable).
   */
  app.put('/api/account/email', async (request, reply) => {
    requireRecentReauth(app, request);
    const { email } = emailChangeSchema.parse(request.body ?? {});
    const user = me(request);
    if (isDisposableEmail(email)) throw badRequest('Les adresses e-mail jetables ne sont pas acceptées : utilisez une adresse durable.');
    if (user.email === email) return reply.status(204).send();
    const now = app.deps.now();
    const holder = get<{ id: number }>(db, 'SELECT id FROM users WHERE email_canonical = ? AND id <> ?', canonicalEmail(email), user.id);
    if (!emailsEnabled(app.deps.config)) {
      if (holder) throw new AppError(409, 'CONFLICT', 'Cette adresse ne peut pas être associée à votre compte. Choisissez-en une autre.');
      run(
        db,
        'UPDATE users SET email = ?, email_canonical = ?, email_verified_at = NULL, updated_at = ? WHERE id = ?',
        email,
        canonicalEmail(email),
        now.toISOString(),
        user.id,
      );
      audit(db, now, { event: 'email_changed', userId: user.id, ip: request.clientIp, details: { verified: false } });
      return reply.status(204).send();
    }
    if (tokensSince(db, user.id, 'email_change', new Date(now.getTime() - 60 * 60 * 1000)) >= EMAIL_CHANGES_PER_HOUR) {
      throw new AppError(429, 'RATE_LIMITED', 'Trop de changements d’adresse demandés. Réessayez dans une heure.');
    }
    if (holder) {
      const r = recipientFor(app, holder.id);
      if (r) dispatch(app, r.to, 'signup_existing', signupExistingMail(r.ctx));
    } else {
      const { token } = createEmailToken(db, now, { userId: user.id, purpose: 'email_change', email });
      const r = recipientFor(app, user.id, email)!;
      dispatch(app, email, 'email_change', emailChangeMail(r.ctx, verifyEmailUrl(app.deps.config.publicUrl, token), TOKEN_HOURS.email_change));
    }
    audit(db, now, { event: 'email_change_requested', userId: user.id, ip: request.clientIp });
    return reply.status(204).send();
  });

  // ───────────── Mot de passe ─────────────

  app.post('/api/account/password', async (request, reply) => {
    requireRecentReauth(app, request);
    const body = passwordChangeSchema.parse(request.body ?? {});
    const user = me(request);
    if (user.password_hash) {
      const key = { kind: 'login' as const, ip: request.clientIp, account: user.username };
      throwIfLimited(app, reply, key);
      if (body.current_password === undefined) throw badRequest('Le mot de passe actuel est obligatoire.');
      if (!(await app.deps.passwords.verify(body.current_password, user.password_hash))) {
        recordAuthFailure(app, key);
        throw badRequest('Mot de passe actuel incorrect.');
      }
    }
    const error = passwordPolicyError(body.new_password, user.username);
    if (error) throw badRequest(error);
    const hash = await app.deps.passwords.hash(body.new_password);
    run(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, nowIso(), user.id);
    const revoked = revokeUserSessions(db, user.id, request.sessionId);
    const tokensRevoked = revokeAllShortcutTokens(db, user.id, nowIso());
    audit(db, app.deps.now(), {
      event: 'password_changed',
      userId: user.id,
      ip: request.clientIp,
      details: { sessions_revoked: revoked, shortcuts_revoked: tokensRevoked },
    });
    return reply.status(204).send();
  });

  // ───────────── TOTP ─────────────

  app.post('/api/account/totp/setup', async (request): Promise<TotpSetupResponse> => {
    emptySchema.parse(request.body ?? {});
    requireSetupAllowed(request);
    const user = me(request);
    if (user.totp_secret_enc) {
      throw new AppError(409, 'CONFLICT', 'L’application d’authentification est déjà configurée. Désactivez-la d’abord.');
    }
    const secret = generateTotpSecret();
    run(
      db,
      'UPDATE users SET totp_pending_enc = ?, totp_pending_at = ? WHERE id = ?',
      encryptTotp(app.deps.config.encryptionKey, user.id, secret, true),
      nowIso(),
      user.id,
    );
    return { secret, otpauth_uri: otpauthUri(user.username, secret) };
  });

  app.post('/api/account/totp/enable', async (request, reply): Promise<RecoveryCodesResponse | undefined> => {
    const body = totpEnableSchema.parse(request.body ?? {});
    requireSetupAllowed(request);
    const user = me(request);
    if (user.totp_secret_enc) throw new AppError(409, 'CONFLICT', 'L’application d’authentification est déjà configurée.');
    const key = { kind: 'login' as const, ip: request.clientIp, account: user.username };
    throwIfLimited(app, reply, key);
    const now = app.deps.now();
    const secret = decryptTotp(app.deps.config.encryptionKey, user.id, user.totp_pending_enc, true);
    if (!secret || !user.totp_pending_at || now.getTime() - Date.parse(user.totp_pending_at) > TOTP_PENDING_MS) {
      throw new AppError(409, 'CONFLICT', 'Configuration expirée : recommencez (nouveau QR code).');
    }
    const step = verifyTotp(base32Decode(secret), body.code, now.getTime(), null);
    if (step === null) {
      recordAuthFailure(app, key);
      throw badRequest('Code incorrect : vérifiez l’heure de votre téléphone et réessayez.');
    }
    const first = !hasSecondFactor(db, user);
    run(
      db,
      `UPDATE users SET totp_secret_enc = ?, totp_last_step = ?, totp_pending_enc = NULL, totp_pending_at = NULL, updated_at = ?
        WHERE id = ?`,
      encryptTotp(app.deps.config.encryptionKey, user.id, secret),
      step,
      now.toISOString(),
      user.id,
    );
    audit(db, now, { event: 'totp_enabled', userId: user.id, ip: request.clientIp });
    const codes = afterSecondFactorAdded(request, reply, user.id, first);
    if (!codes) return reply.status(204).send();
    return { recovery_codes: codes };
  });

  app.delete('/api/account/totp', async (request, reply) => {
    requireRecentReauth(app, request);
    const user = me(request);
    if (!user.totp_secret_enc) throw notFound('Aucune application d’authentification n’est configurée.');
    if (!canStillLogIn(app, user.id, { totp: true })) throw lastMethod();
    run(
      db,
      'UPDATE users SET totp_secret_enc = NULL, totp_last_step = NULL, updated_at = ? WHERE id = ?',
      nowIso(),
      user.id,
    );
    audit(db, app.deps.now(), { event: 'totp_disabled', userId: user.id, ip: request.clientIp });
    return reply.status(204).send();
  });

  // ───────────── Passkeys ─────────────

  const ownPasskey = (userId: number, id: string): PasskeyRow => {
    const row = get<PasskeyRow>(db, 'SELECT * FROM passkeys WHERE id = ? AND user_id = ?', id, userId);
    if (!row) throw notFound('Passkey introuvable.');
    return row;
  };

  app.get('/api/account/passkeys', async (request): Promise<PasskeyInfo[]> =>
    listPasskeys(db, currentUser(request).id).map(toPasskeyInfo),
  );

  app.post('/api/account/passkeys/options', async (request): Promise<PasskeyOptionsResponse> => {
    emptySchema.parse(request.body ?? {});
    requireSetupAllowed(request);
    return registrationOptions(db, app.deps.config, app.deps.now(), me(request), request.sessionId!);
  });

  app.post('/api/account/passkeys/verify', async (request, reply): Promise<PasskeyRegisteredResponse> => {
    const body = passkeyVerifySchema.parse(request.body ?? {});
    requireSetupAllowed(request);
    const user = me(request);
    const first = !hasSecondFactor(db, user);
    const passkey = await verifyRegistration(
      db,
      app.deps.config,
      app.deps.now(),
      user,
      request.sessionId!,
      body.flow,
      body.response,
      body.name ?? 'Passkey',
    );
    audit(db, app.deps.now(), { event: 'passkey_added', userId: user.id, ip: request.clientIp, details: { name: passkey.name } });
    const codes = afterSecondFactorAdded(request, reply, user.id, first);
    return { passkey: toPasskeyInfo(passkey), ...(codes ? { recovery_codes: codes } : {}) };
  });

  app.patch('/api/account/passkeys/:id', async (request): Promise<PasskeyInfo> => {
    const { id } = idParams.parse(request.params);
    const userId = currentUser(request).id;
    ownPasskey(userId, id);
    const body = passkeyRenameSchema.parse(request.body ?? {});
    run(db, 'UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?', body.name, id, userId);
    return toPasskeyInfo(ownPasskey(userId, id));
  });

  app.delete('/api/account/passkeys/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const userId = currentUser(request).id;
    const passkey = ownPasskey(userId, id); // 404 avant tout (ressource d'autrui)
    requireRecentReauth(app, request);
    if (!canStillLogIn(app, userId, { passkeyId: id })) throw lastMethod();
    run(db, 'DELETE FROM passkeys WHERE id = ? AND user_id = ?', id, userId);
    audit(db, app.deps.now(), { event: 'passkey_removed', userId, ip: request.clientIp, details: { name: passkey.name } });
    return reply.status(204).send();
  });

  // ───────────── Codes de secours ─────────────

  app.post('/api/account/recovery-codes', async (request): Promise<RecoveryCodesResponse> => {
    emptySchema.parse(request.body ?? {});
    requireRecentReauth(app, request);
    const user = me(request);
    if (!hasSecondFactor(db, user)) throw new AppError(409, 'CONFLICT', 'Configurez d’abord une double authentification.');
    const codes = regenerateRecoveryCodes(db, app.deps.config.encryptionKey, user.id, nowIso());
    audit(db, app.deps.now(), { event: 'recovery_codes_regenerated', userId: user.id, ip: request.clientIp });
    return { recovery_codes: codes };
  });

  // ───────────── Sessions ─────────────

  app.get('/api/account/sessions', async (request): Promise<SessionInfo[]> =>
    listSessions(db, currentUser(request).id, nowIso()).map((s) => ({
      id: s.public_id,
      current: s.id === request.sessionId,
      created_at: s.created_at,
      last_seen_at: s.last_seen_at,
      ip: s.ip,
      user_agent: s.user_agent,
      auth_method: s.auth_method,
    })),
  );

  app.delete('/api/account/sessions/:id', async (request, reply) => {
    const { id } = idParams.parse(request.params);
    const userId = currentUser(request).id;
    const row = get<{ id: string }>(db, 'SELECT id FROM auth_sessions WHERE public_id = ? AND user_id = ?', id, userId);
    if (!row) throw notFound('Session introuvable.');
    deleteSession(db, row.id);
    audit(db, app.deps.now(), { event: 'session_revoked', userId, ip: request.clientIp, details: { count: 1 } });
    if (row.id === request.sessionId) clearSessionCookie(app, request, reply);
    return reply.status(204).send();
  });

  app.delete('/api/account/sessions', async (request, reply) => {
    const userId = currentUser(request).id;
    const count = revokeUserSessions(db, userId, request.sessionId);
    if (count > 0) audit(db, app.deps.now(), { event: 'session_revoked', userId, ip: request.clientIp, details: { count } });
    return reply.status(204).send();
  });

  // ───────────── Journal, export, suppression ─────────────

  app.get('/api/account/audit', async (request): Promise<AuditEntry[]> => {
    const q = auditQuerySchema.parse(request.query ?? {});
    return listAudit(db, { userId: currentUser(request).id, before: q.before, limit: q.limit });
  });

  app.get('/api/account/export', async (request, reply) => {
    requireRecentReauth(app, request);
    const user = me(request);
    const now = app.deps.now();
    audit(db, now, { event: 'account_exported', userId: user.id, ip: request.clientIp });
    const data = exportAccount(db, user.id, now, app.deps.config.version);
    reply.header('Content-Disposition', `attachment; filename="fitwebapp-${user.username}-${now.toISOString().slice(0, 10)}.json"`);
    return data;
  });

  app.delete('/api/account', async (request, reply) => {
    requireRecentReauth(app, request);
    const user = me(request);
    if (user.role !== 'user' && user.status === 'active' && activeAdminCount(db, user.id) === 0) {
      throw new AppError(409, 'CONFLICT', 'Impossible de supprimer le dernier administrateur actif : nommez d’abord un autre administrateur.');
    }
    if (user.role === 'superadmin' && user.status === 'active' && activeSuperadminCount(db, user.id) === 0) {
      throw new AppError(409, 'CONFLICT', 'Impossible de supprimer le dernier super administrateur : promouvez d’abord un autre compte (CLI).');
    }
    deleteUser(app, user, null, request.clientIp);
    clearSessionCookie(app, request, reply);
    return reply.status(204).send();
  });
}

/** Supprime un compte et toutes ses données (cascade), journal anonymisé. */
export function deleteUser(app: FastifyInstance, user: UserRow, actorId: number | null, ip: string): void {
  const { db } = app.deps;
  transaction(db, () => {
    run(db, 'DELETE FROM users WHERE id = ?', user.id);
    run(db, 'DELETE FROM meta WHERE key = ?', `reminders_defaults_seeded:${user.id}`);
    detachAuditUser(db, user.id);
  });
  audit(db, app.deps.now(), {
    event: 'user_deleted',
    userId: null,
    actorId,
    username: user.username,
    ip,
    details: { by: actorId === null ? 'self' : 'admin' },
  });
}
