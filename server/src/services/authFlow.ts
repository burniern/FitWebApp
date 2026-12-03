/**
 * Étapes communes des flux d'authentification (connexion, invitation, réinitialisation, réauthentification) :
 * limitation, ouverture de session, second facteur, journalisation.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthMethod, MeResponse } from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError } from '../errors';
import { accessEmailMatches, accessEmailMismatch } from '../plugins/access';
import { startSession } from '../plugins/auth';
import { audit } from './audit';
import { loginAlertMail } from './emailTemplates';
import { dispatch, recipientFor } from './mailDelivery';
import { emailsEnabled } from './mailer';
import { base32Decode, decryptSecret, encryptSecret } from './crypto';
import { clearAccountFailures, rateLimitedError, recordFailure, retryAfterS, type LimitKey } from './rateLimit';
import { consumeRecoveryCode } from './recoveryCodes';
import { verifyTotp } from './totp';
import { buildMe, getUserRow, isAdminRole, needsSecondFactorSetup, type UserRow } from './users';

export const INVALID_CREDENTIALS = 'Identifiants incorrects.';
export const invalidCredentials = () => new AppError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);

/** 429 RATE_LIMITED (+ Retry-After) si la limitation s'applique. */
export function throwIfLimited(app: FastifyInstance, reply: FastifyReply, key: LimitKey): void {
  const wait = retryAfterS(app.deps.db, app.deps.now(), key);
  if (wait > 0) {
    reply.header('Retry-After', String(wait));
    throw rateLimitedError(wait);
  }
}

export const recordAuthFailure = (app: FastifyInstance, key: LimitKey) => recordFailure(app.deps.db, app.deps.now(), key);

// ───────────── TOTP ─────────────

export const totpContext = (userId: number) => `totp:${userId}`;
export const totpPendingContext = (userId: number) => `totp-pending:${userId}`;

export const encryptTotp = (key: Buffer, userId: number, secret: string, pending = false) =>
  encryptSecret(key, secret, pending ? totpPendingContext(userId) : totpContext(userId));

/** Secret TOTP déchiffré (base32), null si absent ou indéchiffrable (clé modifiée). */
export function decryptTotp(key: Buffer, userId: number, enc: string | null, pending = false): string | null {
  if (!enc) return null;
  try {
    return decryptSecret(key, enc, pending ? totpPendingContext(userId) : totpContext(userId));
  } catch {
    return null;
  }
}

/**
 * Vérifie un code TOTP du compte et enregistre le pas accepté (anti-rejeu, mise à jour conditionnelle atomique).
 */
export function checkAccountTotp(app: FastifyInstance, user: UserRow, code: string): boolean {
  const secret = decryptTotp(app.deps.config.encryptionKey, user.id, user.totp_secret_enc);
  if (!secret) return false;
  const step = verifyTotp(base32Decode(secret), code, app.deps.now().getTime(), user.totp_last_step);
  if (step === null) return false;
  return (
    run(
      app.deps.db,
      'UPDATE users SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)',
      step,
      user.id,
      step,
    ).changes === 1
  );
}

/**
 * Second facteur saisi (code TOTP ou code de secours). Renvoie la méthode utilisée, ou null si refusé.
 * Code de secours : usage unique, journalisé.
 */
export function checkSecondFactor(
  app: FastifyInstance,
  request: FastifyRequest,
  user: UserRow,
  input: { code?: string | undefined; recovery_code?: string | undefined },
): 'totp' | 'recovery' | null {
  if (input.code !== undefined) return checkAccountTotp(app, user, input.code) ? 'totp' : null;
  if (input.recovery_code !== undefined) {
    const ok = consumeRecoveryCode(app.deps.db, app.deps.config.encryptionKey, user.id, input.recovery_code, app.deps.now().toISOString());
    if (ok) audit(app.deps.db, app.deps.now(), { event: 'recovery_code_used', userId: user.id, ip: request.clientIp });
    return ok ? 'recovery' : null;
  }
  return null;
}

// ───────────── Ouverture de session ─────────────

/**
 * Ouvre la session après une authentification réussie. Compte désactivé → identifiants incorrects ; e-mail
 * Cloudflare Access différent de celui lié au compte → 403 ACCESS_DENIED. Admin sans 2FA (ou compte sans méthode
 * de connexion) : session restreinte. Connexion depuis une nouvelle adresse IP d'un compte à l'e-mail vérifié :
 * alerte par e-mail.
 */
export function completeLogin(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  userId: number,
  method: AuthMethod,
  opts: { auditLogin?: boolean; reauth?: boolean } = {},
): MeResponse {
  const { db, now } = app.deps;
  const user = getUserRow(db, userId);
  if (!user || user.status === 'disabled') throw invalidCredentials();
  if (!accessEmailMatches(app, request, user.access_email)) {
    accessEmailMismatch(app, request, user.id);
    throw new AppError(403, 'ACCESS_DENIED', 'Ce compte n’est pas associé à votre identité Cloudflare Access.');
  }
  const restricted = needsSecondFactorSetup(db, user);
  const knownIp = get(db, 'SELECT 1 FROM auth_sessions WHERE user_id = ? AND ip = ? LIMIT 1', user.id, request.clientIp.slice(0, 64)) !== undefined;
  const sessionId = startSession(app, request, reply, {
    userId: user.id,
    authMethod: method,
    restricted,
    reauth: opts.reauth ?? !restricted,
  });
  clearAccountFailures(db, 'login', user.username);
  if (user.email_canonical) clearAccountFailures(db, 'login', user.email_canonical);
  if (opts.auditLogin ?? true) {
    audit(db, now(), { event: 'login_success', userId: user.id, ip: request.clientIp, details: { method } });
  }
  // Alerte « nouvelle connexion » (e-mail vérifié uniquement : aucun e-mail non essentiel avant vérification).
  if (emailsEnabled(app.deps.config) && !knownIp && user.last_login_at !== null && user.email !== null && user.email_verified_at !== null) {
    const r = recipientFor(app, user.id);
    if (r) {
      // Date dans la langue et le fuseau de l'utilisateur (préférences).
      const when = new Intl.DateTimeFormat(r.ctx.locale ?? 'fr-CH', { timeZone: r.timeZone, dateStyle: 'long', timeStyle: 'short' }).format(now());
      dispatch(app, r.to, 'login_alert', loginAlertMail(r.ctx, when, request.clientIp || 'inconnue'));
    }
  }
  return buildMe(app.deps, user.id, sessionId);
}

/** Supprime la 2FA d'un compte (réinitialisation « appareil perdu ») : TOTP, passkeys, codes de secours. */
export function removeSecondFactors(app: FastifyInstance, userId: number): void {
  const { db } = app.deps;
  transaction(db, () => {
    run(
      db,
      `UPDATE users SET totp_secret_enc = NULL, totp_last_step = NULL, totp_pending_enc = NULL, totp_pending_at = NULL
        WHERE id = ?`,
      userId,
    );
    run(db, 'DELETE FROM passkeys WHERE user_id = ?', userId);
    run(db, 'DELETE FROM recovery_codes WHERE user_id = ?', userId);
  });
}

/**
 * Le compte garde un moyen de connexion après le retrait demandé : `user` → passkey ou mot de passe (2FA
 * facultative) ; `admin`/`superadmin` → passkey, ou mot de passe + TOTP (2FA obligatoire).
 */
export function canStillLogIn(app: FastifyInstance, userId: number, without: { totp?: boolean; passkeyId?: string }): boolean {
  const { db } = app.deps;
  const u = getUserRow(db, userId)!;
  const passkeys = get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ? AND id <> ?',
    userId,
    without.passkeyId ?? '',
  )!.n;
  const totp = u.totp_secret_enc !== null && !without.totp;
  if (!isAdminRole(u.role)) return passkeys > 0 || u.password_hash !== null;
  return passkeys > 0 || (totp && u.password_hash !== null);
}
