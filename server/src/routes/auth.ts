/**
 * Connexion (docs/SECURITE.md §3) : passkey découvrable, ou nom d'utilisateur **ou e-mail** + mot de passe puis
 * code TOTP / code de secours si le compte a une 2FA (ticket intermédiaire de 5 min lié à l'IP) ; déconnexion ;
 * session courante ; réauthentification (mode sensible, 10 min) par mot de passe (+ code si 2FA) ou par passkey.
 * Phase 10 (docs/LANCEMENT_PUBLIC.md) : inscription libre ou sur code d'invitation, vérification d'adresse,
 * mot de passe oublié par e-mail — voir routes/signup.ts.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { LoginResponse, MeResponse, PasskeyOptionsResponse } from '../../../shared/types';
import { get, run } from '../db/index';
import { AppError } from '../errors';
import { clearSessionCookie, currentUser, deleteSession, rotateSession } from '../plugins/auth';
import { audit } from '../services/audit';
import {
  INVALID_CREDENTIALS,
  checkSecondFactor,
  completeLogin,
  invalidCredentials,
  recordAuthFailure,
  throwIfLimited,
} from '../services/authFlow';
import { randomToken, sha256Hex } from '../services/crypto';
import { clearAccountFailures } from '../services/rateLimit';
import { canonicalEmail } from '../services/emailAddress';
import { buildMe, getUserByLogin, getUserRow, hasSecondFactor } from '../services/users';
import { authenticationOptions, verifyAuthentication } from '../services/webauthn';

export const TICKET_TTL_MS = 5 * 60 * 1000;
/** Codes faux tolérés par ticket avant de devoir ressaisir le mot de passe. */
const TICKET_MAX_ATTEMPTS = 5;
/** Plafond de défis WebAuthn en attente (protection contre le remplissage de la table). */
const MAX_PENDING_CHALLENGES = 1000;

const loginSchema = z
  .object({
    /** Nom d'utilisateur ou adresse e-mail. */
    username: z.string().max(320),
    password: z.string().min(1, 'Le mot de passe est obligatoire.').max(1024),
  })
  .strict();

const secondFactorFields = {
  code: z.string().trim().regex(/^\d{6}$/, 'Le code doit comporter 6 chiffres.').optional(),
  recovery_code: z.string().trim().max(20).optional(),
};
const oneFactor = (v: { code?: string | undefined; recovery_code?: string | undefined }) =>
  (v.code === undefined) !== (v.recovery_code === undefined);
const ONE_FACTOR_MESSAGE = 'Indiquez soit le code à 6 chiffres, soit un code de secours.';

const loginTotpSchema = z
  .object({ ticket: z.string().min(1).max(100), ...secondFactorFields })
  .strict()
  .refine(oneFactor, ONE_FACTOR_MESSAGE);

const reauthSchema = z
  .object({ password: z.string().min(1, 'Le mot de passe est obligatoire.').max(1024), ...secondFactorFields })
  .strict();

const emptySchema = z.object({}).strict();
const passkeyVerifySchema = z
  .object({ flow: z.string().min(1).max(100), response: z.record(z.string(), z.unknown()) })
  .strict();

const ticketExpired = () => new AppError(401, 'UNAUTHORIZED', 'Étape de connexion expirée. Recommencez avec votre mot de passe.');

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.post('/api/auth/login', async (request, reply): Promise<LoginResponse> => {
    const body = loginSchema.parse(request.body ?? {});
    const login = body.username.replace(/\s+/g, '').toLowerCase();
    // Délai par compte : une adresse compte sous sa forme canonique (« +étiquette », points Gmail, majuscules) pour
    // qu'on ne puisse pas multiplier les essais sur un même compte en variant l'écriture de l'adresse.
    const key = { kind: 'login' as const, ip: request.clientIp, account: login.includes('@') ? canonicalEmail(login) : login };
    throwIfLimited(app, reply, key);
    const user = getUserByLogin(db, login);
    // Compte inconnu ou sans mot de passe : calcul scrypt factice (même durée, même message).
    const ok = await app.deps.passwords.verify(body.password, user?.password_hash ?? null);
    if (!ok || !user || user.status === 'disabled') {
      recordAuthFailure(app, key);
      audit(db, app.deps.now(), {
        event: 'login_failure',
        userId: user?.id ?? null,
        ip: request.clientIp,
        details: { method: 'password' },
      });
      throw invalidCredentials();
    }
    if (app.deps.passwords.needsRehash(user.password_hash!)) {
      run(db, 'UPDATE users SET password_hash = ? WHERE id = ?', await app.deps.passwords.hash(body.password), user.id);
    }
    if (hasSecondFactor(db, user)) {
      const ticket = randomToken();
      const now = app.deps.now();
      run(db, 'DELETE FROM login_tickets WHERE expires_at <= ? OR user_id = ?', now.toISOString(), user.id);
      run(
        db,
        'INSERT INTO login_tickets (id, user_id, ip, attempts, created_at, expires_at) VALUES (?, ?, ?, 0, ?, ?)',
        sha256Hex(ticket),
        user.id,
        request.clientIp,
        now.toISOString(),
        new Date(now.getTime() + TICKET_TTL_MS).toISOString(),
      );
      return { status: 'totp_required', ticket };
    }
    // Mot de passe sans aucune 2FA : session pleine pour un `user` (2FA facultative), restreinte pour un admin.
    return { status: 'ok', me: completeLogin(app, request, reply, user.id, 'password') };
  });

  app.post('/api/auth/login/totp', async (request, reply): Promise<MeResponse> => {
    const body = loginTotpSchema.parse(request.body ?? {});
    const now = app.deps.now();
    const id = sha256Hex(body.ticket);
    const ticket = get<{ user_id: number; ip: string; attempts: number; expires_at: string }>(
      db,
      'SELECT user_id, ip, attempts, expires_at FROM login_tickets WHERE id = ?',
      id,
    );
    const user = ticket ? getUserRow(db, ticket.user_id) : undefined;
    const key = { kind: 'login' as const, ip: request.clientIp, account: user?.username ?? null };
    throwIfLimited(app, reply, key);
    if (!ticket || !user || ticket.ip !== request.clientIp || Date.parse(ticket.expires_at) <= now.getTime()) {
      if (ticket && Date.parse(ticket.expires_at) <= now.getTime()) run(db, 'DELETE FROM login_tickets WHERE id = ?', id);
      recordAuthFailure(app, { kind: 'login', ip: request.clientIp });
      throw ticketExpired();
    }
    const method = checkSecondFactor(app, request, user, body);
    if (!method) {
      recordAuthFailure(app, key);
      if (ticket.attempts + 1 >= TICKET_MAX_ATTEMPTS) run(db, 'DELETE FROM login_tickets WHERE id = ?', id);
      else run(db, 'UPDATE login_tickets SET attempts = attempts + 1 WHERE id = ?', id);
      audit(db, now, { event: 'login_failure', userId: user.id, ip: request.clientIp, details: { method: 'password_totp' } });
      throw new AppError(401, 'UNAUTHORIZED', 'Code incorrect.');
    }
    run(db, 'DELETE FROM login_tickets WHERE id = ?', id);
    return completeLogin(app, request, reply, user.id, method === 'totp' ? 'password_totp' : 'password_recovery');
  });

  const pendingChallengesGuard = () => {
    const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM webauthn_challenges WHERE expires_at > ?', app.deps.now().toISOString())!.n;
    if (n >= MAX_PENDING_CHALLENGES) throw new AppError(429, 'RATE_LIMITED', 'Trop de demandes en cours. Réessayez dans quelques minutes.');
  };

  app.post('/api/auth/passkey/login/options', async (request): Promise<PasskeyOptionsResponse> => {
    emptySchema.parse(request.body ?? {});
    pendingChallengesGuard();
    return authenticationOptions(db, app.deps.config, app.deps.now(), 'login', null);
  });

  app.post('/api/auth/passkey/login/verify', async (request, reply): Promise<MeResponse> => {
    const body = passkeyVerifySchema.parse(request.body ?? {});
    const key = { kind: 'login' as const, ip: request.clientIp };
    throwIfLimited(app, reply, key);
    let passkey;
    try {
      passkey = await verifyAuthentication(db, app.deps.config, app.deps.now(), 'login', body.flow, body.response, null);
    } catch (err) {
      recordAuthFailure(app, key);
      audit(db, app.deps.now(), { event: 'login_failure', ip: request.clientIp, details: { method: 'passkey' } });
      throw err;
    }
    return completeLogin(app, request, reply, passkey.user_id, 'passkey');
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionId) {
      deleteSession(db, request.sessionId);
      audit(db, app.deps.now(), { event: 'logout', userId: request.user?.id ?? null, ip: request.clientIp });
    }
    clearSessionCookie(app, request, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request): Promise<MeResponse> => buildMe(app.deps, currentUser(request).id, request.sessionId));

  // ───────────── Réauthentification (mode sensible) ─────────────

  app.post('/api/auth/reauth', async (request, reply): Promise<MeResponse> => {
    const body = reauthSchema.parse(request.body ?? {});
    const user = getUserRow(db, currentUser(request).id)!;
    const key = { kind: 'login' as const, ip: request.clientIp, account: user.username };
    throwIfLimited(app, reply, key);
    if (!user.password_hash) {
      throw new AppError(400, 'VALIDATION', 'Ce compte n’a pas de mot de passe : confirmez avec votre passkey.');
    }
    // Compte sans 2FA (facultative pour un `user`) : le mot de passe seul suffit.
    const passwordOnly = !hasSecondFactor(db, user);
    if (passwordOnly && (body.code !== undefined || body.recovery_code !== undefined)) {
      throw new AppError(400, 'VALIDATION', 'Aucune double authentification n’est configurée : saisissez seulement votre mot de passe.');
    }
    if (!passwordOnly && !oneFactor(body)) throw new AppError(400, 'VALIDATION', ONE_FACTOR_MESSAGE);
    if (body.code !== undefined && !user.totp_secret_enc) {
      throw new AppError(400, 'VALIDATION', 'Aucune application d’authentification n’est configurée : utilisez un code de secours ou votre passkey.');
    }
    const passwordOk = await app.deps.passwords.verify(body.password, user.password_hash);
    const method = passwordOk ? (passwordOnly ? 'password' : checkSecondFactor(app, request, user, body)) : null;
    if (!method) {
      recordAuthFailure(app, key);
      audit(db, app.deps.now(), { event: 'login_failure', userId: user.id, ip: request.clientIp, details: { method: 'reauth' } });
      throw new AppError(401, 'UNAUTHORIZED', INVALID_CREDENTIALS);
    }
    clearAccountFailures(db, 'login', user.username);
    rotateSession(app, request, reply, { reauth: true });
    return buildMe(app.deps, user.id, request.sessionId);
  });

  app.post('/api/auth/reauth/passkey/options', async (request): Promise<PasskeyOptionsResponse> => {
    emptySchema.parse(request.body ?? {});
    pendingChallengesGuard();
    const user = currentUser(request);
    return authenticationOptions(db, app.deps.config, app.deps.now(), 'reauth', { id: user.id, sessionId: request.sessionId! });
  });

  app.post('/api/auth/reauth/passkey/verify', async (request, reply): Promise<MeResponse> => {
    const body = passkeyVerifySchema.parse(request.body ?? {});
    const user = currentUser(request);
    const key = { kind: 'login' as const, ip: request.clientIp };
    throwIfLimited(app, reply, key);
    try {
      await verifyAuthentication(db, app.deps.config, app.deps.now(), 'reauth', body.flow, body.response, {
        userId: user.id,
        sessionId: request.sessionId!,
      });
    } catch (err) {
      recordAuthFailure(app, key);
      throw err;
    }
    rotateSession(app, request, reply, { reauth: true });
    return buildMe(app.deps, user.id, request.sessionId);
  });
}
