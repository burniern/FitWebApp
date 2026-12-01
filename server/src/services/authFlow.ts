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
import { base32Decode, decryptSecret, encryptSecret } from './crypto';
import { clearAccountFailures, rateLimitedError, recordFailure, retryAfterS, type LimitKey } from './rateLimit';
import { consumeRecoveryCode } from './recoveryCodes';
import { verifyTotp } from './totp';
import { buildMe, getUserRow, hasSecondFactor, type UserRow } from './users';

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
 * Cloudflare Access différent de celui lié au compte → 403 ACCESS_DENIED. Sans 2FA : session restreinte.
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
  const restricted = !hasSecondFactor(db, user);
  const sessionId = startSession(app, request, reply, {
    userId: user.id,
    authMethod: method,
    restricted,
    reauth: opts.reauth ?? !restricted,
  });
  clearAccountFailures(db, 'login', user.username);
  if (opts.auditLogin ?? true) {
    audit(db, now(), { event: 'login_success', userId: user.id, ip: request.clientIp, details: { method } });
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

/** Le compte ne garde qu'un moyen de connexion avec 2FA : passkey, ou mot de passe + TOTP. */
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
  return passkeys > 0 || (totp && u.password_hash !== null);
}
