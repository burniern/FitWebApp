/**
 * Inscription et e-mails du compte (phase 10, docs/LANCEMENT_PUBLIC.md) :
 * - POST /api/auth/signup : mode `open` ou `invite_only` (réglage plateforme + code d'invitation à usages),
 *   Cloudflare Turnstile, âge minimum 18 ans (année de naissance), CGU et consentement santé obligatoires
 *   (horodatés + version), politique de mot de passe, 3 inscriptions/jour par IP (/64 en IPv6) + plafond global,
 *   domaines jetables refusés, anti-énumération (même réponse si l'e-mail ou le nom est déjà pris ; le titulaire de
 *   l'adresse est prévenu par e-mail). Ouvre une session (restreinte sans mot de passe tant qu'aucune passkey n'est
 *   ajoutée) et envoie le lien de vérification. Les comptes jamais vérifiés sont purgés après 7 jours.
 * - POST /api/auth/email/verify (public) ; POST /api/auth/email/resend (limité).
 * - POST /api/auth/password/forgot (204 systématique, limité, Turnstile) ; POST /api/auth/password/reset (aucune
 *   session ouverte, sessions révoquées, la 2FA éventuelle reste exigée à la connexion).
 * Mode « e-mails désactivés » (sans RESEND_API_KEY, phase amis) : l'inscription fonctionne sans aucun envoi, la
 * vérification n'est pas exigée, « mot de passe oublié » répond 204 sans rien envoyer (l'interface ne le propose pas :
 * `PublicConfig.emails_enabled`) ; un admin génère un lien de réinitialisation affiché à l'écran. Sans Turnstile :
 * anti-robots désactivé, les autres limites restent.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { EmailVerifyResponse, MeResponse } from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { currentUser, optionalSession, revokeUserSessions, startSession } from '../plugins/auth';
import { audit } from '../services/audit';
import { recordAuthFailure, throwIfLimited } from '../services/authFlow';
import { revokeAllShortcutTokens } from '../services/shortcutTokens';
import { localDate } from '../services/dates';
import { canonicalEmail, emailSchema, ipPrefix, isDisposableEmail } from '../services/emailAddress';
import { emailChangedMail, resetPasswordMail, signupExistingMail, verifyEmailMail } from '../services/emailTemplates';
import {
  TOKEN_HOURS,
  consumeEmailToken,
  createEmailToken,
  findValidEmailToken,
  resetPasswordUrl,
  tokensSince,
  verifyEmailUrl,
} from '../services/emailTokens';
import { consumeInviteCode, findValidInviteCode } from '../services/inviteCodes';
import { attemptsSince, dispatch, recipientFor, recordAttempt } from '../services/mailDelivery';
import { emailsEnabled } from '../services/mailer';
import { passwordPolicyError } from '../services/passwords';
import { getSettings } from '../services/platformSettings';
import { fromLocaleTag, signupTimeZone } from '../services/preferences';
import { verifyTurnstile } from '../services/turnstile';
import {
  activateIfReady,
  buildMe,
  createUser,
  displayNameSchema,
  getUserByEmail,
  getUserByUsername,
  getUserRow,
  needsSecondFactorSetup,
  usernameSchema,
} from '../services/users';

export const MIN_AGE = 18;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** Inscriptions par jour et par IP (préfixe /64 en IPv6). */
export const SIGNUPS_PER_IP_PER_DAY = 3;
/** Demandes « mot de passe oublié » par heure et par IP, puis par heure et par compte (silencieux). */
export const FORGOT_PER_IP_PER_HOUR = 5;
export const RESET_MAILS_PER_ACCOUNT_PER_HOUR = 3;
/** Renvois du lien de vérification : 3 par heure, 60 s d'intervalle minimum. */
export const RESEND_PER_HOUR = 3;
export const RESEND_INTERVAL_MS = 60_000;

export const SIGNUP_REFUSED_MESSAGE =
  'Impossible de créer ce compte avec ces informations. Si vous avez déjà un compte, connectez-vous ou utilisez « Mot de passe oublié » ; sinon, choisissez un autre nom d’utilisateur.';

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const tokenSchema = z.string({ error: 'Lien invalide.' }).regex(TOKEN_RE, 'Lien invalide.');
const turnstileField = z.string().max(2048).optional();

const signupSchema = z
  .object({
    email: emailSchema,
    username: usernameSchema,
    display_name: displayNameSchema,
    password: z.string().max(1024).optional(),
    invite_code: z.string().trim().max(40).optional(),
    birth_year: z.number({ error: 'Année de naissance obligatoire.' }).int('Année de naissance invalide.').min(1900, 'Année de naissance invalide.').max(2100, 'Année de naissance invalide.'),
    accept_terms: z.boolean({ error: 'Acceptation des conditions obligatoire.' }),
    consent_health_data: z.boolean({ error: 'Consentement au traitement des données de santé obligatoire.' }),
    turnstile_token: turnstileField,
    locale: z
      .string()
      .regex(/^[a-z]{2}(-[A-Z]{2})?$/, 'Langue invalide (ex. fr-CH).')
      .optional(),
    // Fuseau IANA détecté par le navigateur (phase 12) ; inconnu → fuseau par défaut (jamais bloquant).
    timezone: z.string({ error: 'Fuseau horaire : texte attendu.' }).max(64, 'Fuseau horaire invalide.').optional(),
    // Thème et confort choisis avant la création du compte (phase 13), comme la langue.
    theme: z.enum(['auto', 'light', 'dark'], { error: 'Thème invalide.' }).optional(),
    comfort: z.boolean({ error: 'Mode « grand confort » : booléen attendu.' }).optional(),
  })
  .strict();
const verifySchema = z.object({ token: tokenSchema }).strict();
const forgotSchema = z.object({ email: emailSchema, turnstile_token: turnstileField }).strict();
const resetSchema = z.object({ token: tokenSchema, password: z.string().max(1024) }).strict();
const emptySchema = z.object({}).strict();

const tooMany = (message: string) => new AppError(429, 'RATE_LIMITED', message);
const invalidLink = () => notFound('Lien invalide, expiré ou déjà utilisé.');

export async function signupRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const tokenKey = (ip: string) => ({ kind: 'token' as const, ip });

  /** Envoie le lien de vérification de l'adresse du compte (rien en mode « e-mails désactivés »). */
  const sendVerification = (userId: number) => {
    const u = getUserRow(db, userId);
    if (!u?.email || !emailsEnabled(app.deps.config)) return;
    const { token } = createEmailToken(db, app.deps.now(), { userId, purpose: 'verify', email: u.email });
    const r = recipientFor(app, userId)!;
    dispatch(app, r.to, 'verify', verifyEmailMail(r.ctx, verifyEmailUrl(app.deps.config.publicUrl, token), TOKEN_HOURS.verify));
  };

  // ───────────── Inscription ─────────────

  app.post('/api/auth/signup', async (request, reply): Promise<MeResponse> => {
    const now = app.deps.now();
    const prefix = ipPrefix(request.clientIp);
    if (attemptsSince(db, 'signup', prefix, new Date(now.getTime() - DAY_MS)) >= SIGNUPS_PER_IP_PER_DAY) {
      reply.header('Retry-After', String(24 * 3600));
      throw tooMany('Trop d’inscriptions depuis cette connexion aujourd’hui. Réessayez demain.');
    }
    const body = signupSchema.parse(request.body ?? {});
    if (!body.accept_terms) throw badRequest('Acceptez les conditions d’utilisation et la politique de confidentialité pour créer un compte.');
    if (!body.consent_health_data) {
      throw badRequest('Votre consentement au traitement de vos données de santé (poids, alimentation, entraînement) est nécessaire pour utiliser FitWebApp.');
    }
    const year = Number(localDate(now, app.deps.config.tz).slice(0, 4));
    if (body.birth_year > year || year - body.birth_year < MIN_AGE) {
      throw badRequest(`Vous devez avoir au moins ${MIN_AGE} ans pour utiliser FitWebApp.`);
    }
    if (body.password !== undefined) {
      const error = passwordPolicyError(body.password, body.username);
      if (error) throw badRequest(error);
    }
    if (isDisposableEmail(body.email)) {
      throw badRequest('Les adresses e-mail jetables ne sont pas acceptées : utilisez une adresse durable.');
    }
    const settings = getSettings(db, app.deps.config);
    await verifyTurnstile(app.deps, body.turnstile_token, request.clientIp, 'signup');

    let inviteId: number | null = null;
    if (settings.signup_mode === 'invite_only') {
      throwIfLimited(app, reply, tokenKey(request.clientIp));
      const code = body.invite_code ? findValidInviteCode(db, app.deps.config.encryptionKey, now, body.invite_code) : undefined;
      if (!code) {
        if (body.invite_code) recordAuthFailure(app, tokenKey(request.clientIp));
        throw badRequest(
          body.invite_code
            ? 'Code d’invitation invalide, expiré ou épuisé.'
            : 'Les inscriptions se font actuellement sur invitation : saisissez votre code d’invitation.',
        );
      }
      inviteId = code.id;
    }
    // Plafond global : comptes créés par inscription (avec adresse) dans les dernières 24 h.
    const created24h = get<{ n: number }>(
      db,
      "SELECT COUNT(*) AS n FROM audit_log WHERE event = 'signup' AND at >= ?",
      new Date(now.getTime() - DAY_MS).toISOString(),
    )!.n;
    if (created24h >= app.deps.config.signupDailyLimit) {
      throw tooMany('Les inscriptions sont momentanément limitées. Réessayez demain.');
    }
    recordAttempt(db, 'signup', prefix, now);

    // Le hachage précède le contrôle des doublons : même durée de traitement dans les deux cas.
    const passwordHash = body.password === undefined ? null : await app.deps.passwords.hash(body.password);
    const refuse = (reason: string): never => {
      audit(db, app.deps.now(), { event: 'signup_rejected', ip: request.clientIp, details: { reason } });
      throw new AppError(409, 'CONFLICT', SIGNUP_REFUSED_MESSAGE);
    };
    const holder = getUserByEmail(db, body.email);
    if (holder) {
      // Le titulaire de l'adresse est prévenu (aucune information n'est donnée à l'auteur de la tentative).
      const r = emailsEnabled(app.deps.config) ? recipientFor(app, holder.id) : null;
      if (r) dispatch(app, r.to, 'signup_existing', signupExistingMail(r.ctx));
      refuse('email_taken');
    }
    if (getUserByUsername(db, body.username)) refuse('username_taken');

    const iso = app.deps.now().toISOString();
    let userId: number;
    try {
      userId = transaction(db, () => {
        if (inviteId !== null && !consumeInviteCode(db, inviteId, iso)) throw badRequest('Code d’invitation invalide, expiré ou épuisé.');
        return createUser(
          db,
          {
            username: body.username,
            display_name: body.display_name,
            role: 'user',
            status: passwordHash ? 'active' : 'pending',
            password_hash: passwordHash,
            email: body.email,
            birth_year: body.birth_year,
            locale: body.locale ?? 'fr-CH',
            consent_version: app.deps.config.legalVersion,
            health_consent: true,
            // Préférences initiales : langue et pays déduits de `locale` (ex. fr-CH), fuseau du navigateur.
            preferences: {
              ...fromLocaleTag(body.locale),
              timezone: signupTimeZone(body.timezone) ?? app.deps.config.tz,
              theme: body.theme,
              comfort: body.comfort,
            },
          },
          iso,
        );
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof Error && /UNIQUE/.test(err.message)) return refuse('unique');
      throw err;
    }
    audit(db, app.deps.now(), {
      event: 'signup',
      userId,
      ip: request.clientIp,
      details: { mode: settings.signup_mode, invite: inviteId !== null, passkey_only: passwordHash === null },
    });
    sendVerification(userId);
    const user = getUserRow(db, userId)!;
    const restricted = needsSecondFactorSetup(db, user);
    const sessionId = startSession(app, request, reply, { userId, authMethod: 'signup', restricted, reauth: !restricted });
    reply.status(201);
    return buildMe(app.deps, userId, sessionId);
  });

  // ───────────── Vérification de l'adresse ─────────────

  app.post('/api/auth/email/verify', async (request, reply): Promise<EmailVerifyResponse> => {
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const body = verifySchema.parse(request.body ?? {});
    const now = app.deps.now();
    const row = findValidEmailToken(db, now, body.token, ['verify', 'email_change']);
    const user = row ? getUserRow(db, row.user_id) : undefined;
    if (!row || !user || (row.purpose === 'verify' && user.email !== row.email)) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidLink();
    }
    const iso = now.toISOString();
    if (row.purpose === 'verify') {
      transaction(db, () => {
        if (!consumeEmailToken(db, row.id, iso)) throw invalidLink();
        run(db, 'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?', iso, iso, user.id);
      });
      audit(db, now, { event: 'email_verified', userId: user.id, ip: request.clientIp });
    } else {
      const canonical = canonicalEmail(row.email);
      const taken = get<{ id: number }>(db, 'SELECT id FROM users WHERE email_canonical = ? AND id <> ?', canonical, user.id);
      if (taken) {
        consumeEmailToken(db, row.id, iso);
        throw new AppError(409, 'CONFLICT', 'Cette adresse ne peut pas être associée à votre compte. Choisissez-en une autre.');
      }
      const previous = user.email_verified_at ? user.email : null;
      const r = previous && previous !== row.email ? recipientFor(app, user.id, previous) : null;
      transaction(db, () => {
        if (!consumeEmailToken(db, row.id, iso)) throw invalidLink();
        run(
          db,
          'UPDATE users SET email = ?, email_canonical = ?, email_verified_at = ?, updated_at = ? WHERE id = ?',
          row.email,
          canonical,
          iso,
          iso,
          user.id,
        );
        // Les liens envoyés à l'ancienne adresse ne valent plus.
        run(db, "UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL AND purpose IN ('verify', 'reset')", iso, user.id);
      });
      if (r) dispatch(app, r.to, 'email_changed', emailChangedMail(r.ctx));
      audit(db, now, { event: 'email_changed', userId: user.id, ip: request.clientIp });
    }
    const session = optionalSession(app, request);
    if (session && session.userId === user.id) return buildMe(app.deps, user.id, session.id);
    return { status: 'email_verified' };
  });

  app.post('/api/auth/email/resend', async (request, reply) => {
    emptySchema.parse(request.body ?? {});
    const user = getUserRow(db, currentUser(request).id)!;
    if (!user.email || user.email_verified_at || !emailsEnabled(app.deps.config)) return reply.status(204).send();
    const now = app.deps.now();
    const last = get<{ created_at: string }>(
      db,
      "SELECT created_at FROM email_tokens WHERE user_id = ? AND purpose = 'verify' ORDER BY id DESC LIMIT 1",
      user.id,
    );
    if (
      tokensSince(db, user.id, 'verify', new Date(now.getTime() - HOUR_MS)) >= RESEND_PER_HOUR ||
      (last && now.getTime() - Date.parse(last.created_at) < RESEND_INTERVAL_MS)
    ) {
      reply.header('Retry-After', '60');
      throw tooMany('Un lien vient d’être envoyé. Vérifiez votre boîte de réception (et les indésirables), puis réessayez plus tard.');
    }
    recordAttempt(db, 'resend', ipPrefix(request.clientIp), now);
    sendVerification(user.id);
    return reply.status(204).send();
  });

  // ───────────── Mot de passe oublié ─────────────

  app.post('/api/auth/password/forgot', async (request, reply) => {
    const now = app.deps.now();
    const prefix = ipPrefix(request.clientIp);
    if (attemptsSince(db, 'forgot', prefix, new Date(now.getTime() - HOUR_MS)) >= FORGOT_PER_IP_PER_HOUR) {
      reply.header('Retry-After', '3600');
      throw tooMany('Trop de demandes depuis cette connexion. Réessayez dans une heure.');
    }
    const body = forgotSchema.parse(request.body ?? {});
    await verifyTurnstile(app.deps, body.turnstile_token, request.clientIp, 'forgot');
    recordAttempt(db, 'forgot', prefix, now);
    const user = getUserByEmail(db, body.email);
    // Compte inconnu, désactivé ou trop de liens récents : même réponse (204), aucun e-mail.
    if (emailsEnabled(app.deps.config) && user && user.status !== 'disabled' && user.email && tokensSince(db, user.id, 'reset', new Date(now.getTime() - HOUR_MS)) < RESET_MAILS_PER_ACCOUNT_PER_HOUR) {
      const { token } = createEmailToken(db, now, { userId: user.id, purpose: 'reset', email: user.email });
      const r = recipientFor(app, user.id)!;
      dispatch(app, r.to, 'reset', resetPasswordMail(r.ctx, resetPasswordUrl(app.deps.config.publicUrl, token), TOKEN_HOURS.reset, false));
      audit(db, now, { event: 'password_reset_requested', userId: user.id, ip: request.clientIp, details: { via: 'email' } });
    }
    return reply.status(204).send();
  });

  app.post('/api/auth/password/reset', async (request, reply): Promise<{ status: 'password_reset' }> => {
    throwIfLimited(app, reply, tokenKey(request.clientIp));
    const body = resetSchema.parse(request.body ?? {});
    const now = app.deps.now();
    const row = findValidEmailToken(db, now, body.token, ['reset']);
    const user = row ? getUserRow(db, row.user_id) : undefined;
    if (!row || !user) {
      recordAuthFailure(app, tokenKey(request.clientIp));
      throw invalidLink();
    }
    const error = passwordPolicyError(body.password, user.username);
    if (error) throw badRequest(error);
    const hash = await app.deps.passwords.hash(body.password);
    const iso = app.deps.now().toISOString();
    transaction(db, () => {
      if (!consumeEmailToken(db, row.id, iso)) throw invalidLink();
      run(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, iso, user.id);
      // Le lien reçu prouve la maîtrise de l'adresse.
      if (user.email === row.email) {
        run(db, 'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?', iso, user.id);
      }
      run(db, "UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND purpose = 'reset' AND used_at IS NULL", iso, user.id);
      revokeUserSessions(db, user.id);
      // Reprise du compte : les jetons des Raccourcis sont révoqués comme les sessions.
      revokeAllShortcutTokens(db, user.id, iso);
      activateIfReady(db, user.id, iso);
    });
    audit(db, app.deps.now(), {
      event: 'user_reset',
      userId: user.id,
      actorId: row.created_by,
      ip: request.clientIp,
      details: { step: 'accepted', via: 'email', changed: 'password' },
    });
    // Aucune session : connexion normale ensuite (la 2FA éventuelle reste exigée).
    return { status: 'password_reset' };
  });
}
