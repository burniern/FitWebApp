/**
 * Sessions et garde d'authentification (docs/SECURITE.md §3).
 * - Jeton opaque 256 bits, seul son SHA-256 est stocké (`auth_sessions`) ; inactivité 30 j, absolue 90 j.
 * - Cookie `__Host-fw_session` (Secure, httpOnly, SameSite=Lax, Path=/) dès que PUBLIC_URL ou la requête est en
 *   HTTPS ; `fw_session` uniquement en développement HTTP.
 * - Toute route /api/* (sauf routes publiques) et /media/* exige une session d'un compte non désactivé (401).
 * - Session restreinte (2FA à configurer) : seules les routes de configuration de la 2FA, /me et /logout sont
 *   permises (403 FORBIDDEN sinon). Phase 10 : 2FA facultative pour les `user` (session restreinte seulement sans
 *   aucune méthode de connexion — inscription « passkey seule » en cours) ; pour `admin`/`superadmin`, l'absence
 *   de 2FA est recalculée à chaque requête depuis la base.
 * - Consentement (phase 10) : tant que la version des CGU acceptée diffère de LEGAL_VERSION, seules les routes de
 *   consentement, de compte, de réauthentification et de déconnexion sont permises (403 CONSENT_REQUIRED).
 * - Si Cloudflare Access est actif et que le compte a un `access_email`, il doit correspondre au JWT (403).
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AuthMethod } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { AppError, unauthorized } from '../errors';
import { randomToken, sha256Hex } from '../services/crypto';
import { REAUTH_WINDOW_MS, isAdminRole } from '../services/users';
import type { RequestUser } from '../types';
import { accessEmailMatches, accessEmailMismatch } from './access';
import { sendError } from './errors';

export { sha256Hex };

export const SESSION_COOKIE = 'fw_session';
export const SECURE_SESSION_COOKIE = '__Host-fw_session';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Expiration absolue d'une session (docs/SECURITE.md §3). */
export const SESSION_ABSOLUTE_MS = 90 * DAY_MS;
/** Expiration d'inactivité, prolongée à l'usage (sans dépasser l'expiration absolue). */
export const SESSION_IDLE_MS = 30 * DAY_MS;
/** La prolongation glissante n'écrit en base qu'une fois par jour au plus. */
const REFRESH_INTERVAL_MS = DAY_MS;

/** Motifs de routes accessibles sans session. */
export const PUBLIC_ROUTES = new Set([
  '/api/health',
  // Phase 16 : état de préparation pour la supervision (états seulement, routes/health.ts).
  '/api/health/ready',
  '/api/auth/login',
  '/api/auth/login/totp',
  '/api/auth/passkey/login/options',
  '/api/auth/passkey/login/verify',
  '/api/invitations/:token',
  '/api/invitations/accept',
  '/api/reset/:token',
  '/api/reset/accept',
  // Phase 10 : inscription, e-mail, mot de passe oublié, configuration publique.
  '/api/public/config',
  '/api/auth/signup',
  '/api/auth/email/verify',
  '/api/auth/password/forgot',
  '/api/auth/password/reset',
  // Phase 15 : webhook Stripe (authentifié par la signature Stripe-Signature, routes/webhooks.ts).
  '/api/webhooks/stripe',
  // Phase 21 : Raccourcis iPhone (authentifiés par un jeton personnel `Authorization: Bearer`, jamais par cookie ;
  // routes/shortcuts.ts). Le cookie de session n'y est jamais lu.
  '/api/shortcuts/water',
  '/api/shortcuts/weight',
  '/api/shortcuts/steps',
  '/api/shortcuts/wellbeing',
]);

/** Routes permises à une session restreinte (configuration de la 2FA). */
export const RESTRICTED_ALLOWED = new Set([
  'GET /api/auth/me',
  'HEAD /api/auth/me',
  'POST /api/auth/logout',
  'GET /api/account',
  'HEAD /api/account',
  'POST /api/account/totp/setup',
  'POST /api/account/totp/enable',
  'POST /api/account/passkeys/options',
  'POST /api/account/passkeys/verify',
  'POST /api/account/consent',
  // Langue, thème, confort : réglables dès l'écran de configuration de la 2FA.
  'GET /api/account/preferences',
  'HEAD /api/account/preferences',
  'PUT /api/account/preferences',
]);

/** Routes permises tant que le consentement (CGU, données de santé) n'est pas donné pour la version courante. */
export function consentAllows(method: string, route: string): boolean {
  if (route === '/api/account' || route.startsWith('/api/account/')) return true;
  if (route.startsWith('/api/auth/reauth')) return true;
  return new Set(['GET /api/auth/me', 'HEAD /api/auth/me', 'POST /api/auth/logout', 'POST /api/auth/email/resend']).has(`${method} ${route}`);
}

function pathOf(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

const isApiOrMedia = (path: string) =>
  path === '/api' || path.startsWith('/api/') || path === '/media' || path.startsWith('/media/');

/**
 * Le routeur décode les « %xx » du chemin (`/%61pi/profile` atteint `/api/profile`) : si une route est atteinte,
 * la décision porte sur son motif ; sinon sur le chemin brut et décodé. Chemin indécodable → session exigée.
 */
export function requiresAuth(url: string, routePattern?: string): boolean {
  if (routePattern !== undefined && routePattern !== '' && !routePattern.includes('*')) {
    return isApiOrMedia(routePattern) && !PUBLIC_ROUTES.has(routePattern);
  }
  if (routePattern !== undefined && isApiOrMedia(routePattern)) return true;
  const raw = pathOf(url);
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return true;
  }
  return isApiOrMedia(raw) || isApiOrMedia(path);
}

// ───────────── Cookie ─────────────

/** Le cookie de session doit être `Secure` (`__Host-`) : PUBLIC_URL en HTTPS ou requête HTTPS. */
export function secureCookies(app: FastifyInstance, request: FastifyRequest): boolean {
  return app.deps.config.publicUrl.startsWith('https://') || request.isHttps;
}

export function sessionCookieName(app: FastifyInstance, request: FastifyRequest): string {
  return secureCookies(app, request) ? SECURE_SESSION_COOKIE : SESSION_COOKIE;
}

/** Jeton de session de la requête (seul le nom de cookie applicable est lu). */
export function sessionToken(app: FastifyInstance, request: FastifyRequest): string | undefined {
  return request.cookies[sessionCookieName(app, request)];
}

export function setSessionCookie(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, token: string) {
  const secure = secureCookies(app, request);
  reply.setCookie(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_ABSOLUTE_MS / 1000,
    secure,
  });
}

export function clearSessionCookie(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
  const secure = secureCookies(app, request);
  reply.clearCookie(secure ? SECURE_SESSION_COOKIE : SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', path: '/', secure });
}

// ───────────── Sessions ─────────────

export interface NewSession {
  userId: number;
  authMethod: AuthMethod;
  userAgent?: string | undefined;
  ip?: string | null;
  restricted?: boolean;
  /** Authentification forte récente (connexion complète) : ouvre le mode sensible. */
  reauth?: boolean;
}

/** Crée une session pour un utilisateur, renvoie le jeton en clair (seul son sha256 est stocké). */
export function createSession(db: Db, now: Date, s: NewSession): string {
  const token = randomToken();
  const iso = now.toISOString();
  run(
    db,
    `INSERT INTO auth_sessions (id, public_id, user_id, created_at, last_seen_at, expires_at, idle_expires_at, ip,
       user_agent, auth_method, reauth_at, restricted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    randomToken().slice(0, 22),
    s.userId,
    iso,
    iso,
    new Date(now.getTime() + SESSION_ABSOLUTE_MS).toISOString(),
    new Date(now.getTime() + SESSION_IDLE_MS).toISOString(),
    s.ip?.slice(0, 64) ?? null,
    s.userAgent?.slice(0, 300) ?? null,
    s.authMethod,
    s.reauth && !s.restricted ? iso : null,
    s.restricted ? 1 : 0,
  );
  run(db, 'DELETE FROM auth_sessions WHERE expires_at <= ? OR idle_expires_at <= ?', iso, iso);
  return token;
}

export function deleteSession(db: Db, sessionId: string): void {
  run(db, 'DELETE FROM auth_sessions WHERE id = ?', sessionId);
}

/** Révoque toutes les sessions d'un utilisateur, sauf `exceptId`. Renvoie le nombre de sessions révoquées. */
export function revokeUserSessions(db: Db, userId: number, exceptId?: string | null): number {
  return run(db, 'DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?', userId, exceptId ?? '').changes;
}

/**
 * Rotation du jeton de la session courante (élévation : réauthentification, fin de configuration de la 2FA).
 * `reauth` ouvre le mode sensible, `unrestrict` lève la restriction. Pose le nouveau cookie.
 */
export function rotateSession(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  changes: { reauth?: boolean; unrestrict?: boolean },
): string {
  const old = request.sessionId;
  if (!old) throw unauthorized('Session absente ou expirée. Veuillez vous reconnecter.');
  const token = randomToken();
  const id = sha256Hex(token);
  const iso = app.deps.now().toISOString();
  run(
    app.deps.db,
    `UPDATE auth_sessions SET id = ?, last_seen_at = ?,
       reauth_at = CASE WHEN ? THEN ? ELSE reauth_at END,
       restricted = CASE WHEN ? THEN 0 ELSE restricted END
     WHERE id = ?`,
    id,
    iso,
    changes.reauth ? 1 : 0,
    iso,
    changes.unrestrict ? 1 : 0,
    old,
  );
  request.sessionId = id;
  if (request.user && changes.unrestrict) request.user = { ...request.user, restricted: false };
  setSessionCookie(app, request, reply, token);
  return id;
}

/**
 * Ouvre une nouvelle session après une authentification (connexion, invitation, réinitialisation) : la session
 * éventuellement présente dans le cookie est supprimée (rotation), le nouveau cookie est posé.
 * Renvoie l'identifiant (sha256) de la nouvelle session.
 */
export function startSession(
  app: FastifyInstance,
  request: FastifyRequest,
  reply: FastifyReply,
  s: Omit<NewSession, 'ip' | 'userAgent'>,
): string {
  const { db, now } = app.deps;
  const previous = sessionToken(app, request);
  if (previous) deleteSession(db, sha256Hex(previous));
  const token = createSession(db, now(), { ...s, ip: request.clientIp, userAgent: request.headers['user-agent'] });
  run(db, 'UPDATE users SET last_login_at = ? WHERE id = ?', now().toISOString(), s.userId);
  setSessionCookie(app, request, reply, token);
  const id = sha256Hex(token);
  request.sessionId = id;
  return id;
}

/** Réauthentification récente (< 10 min) de la session courante, sinon 403 REAUTH_REQUIRED. */
export function requireRecentReauth(app: FastifyInstance, request: FastifyRequest): void {
  const row = request.sessionId
    ? get<{ reauth_at: string | null }>(app.deps.db, 'SELECT reauth_at FROM auth_sessions WHERE id = ?', request.sessionId)
    : undefined;
  const at = row?.reauth_at ? Date.parse(row.reauth_at) : NaN;
  const now = app.deps.now().getTime();
  if (!(Number.isFinite(at) && now - at < REAUTH_WINDOW_MS && at <= now + 60_000)) {
    throw new AppError(403, 'REAUTH_REQUIRED', 'Confirmez votre identité pour effectuer cette action.');
  }
}

/** Sessions actives d'un utilisateur (liste « Mes sessions »). */
export function listSessions(db: Db, userId: number, nowIso: string) {
  return all<{
    id: string;
    public_id: string;
    created_at: string;
    last_seen_at: string;
    ip: string | null;
    user_agent: string | null;
    auth_method: AuthMethod;
  }>(
    db,
    `SELECT id, public_id, created_at, last_seen_at, ip, user_agent, auth_method FROM auth_sessions
      WHERE user_id = ? AND expires_at > ? AND idle_expires_at > ? ORDER BY last_seen_at DESC`,
    userId,
    nowIso,
    nowIso,
  );
}

// ───────────── Garde ─────────────

interface SessionLookup {
  id: string;
  user_id: number;
  last_seen_at: string;
  expires_at: string;
  restricted: number;
  role: RequestUser['role'];
  access_email: string | null;
  has_password: number;
  has_totp: number;
  passkeys: number;
  consent_version: string | null;
}

/**
 * Restriction : drapeau de la session (posé à l'ouverture selon needsSecondFactorSetup, levé à l'ajout d'une 2FA)
 * **ou** compte `admin`/`superadmin` sans 2FA, recalculé à chaque requête (rôle attribué après l'ouverture).
 */
const restrictedOf = (s: Pick<SessionLookup, 'role' | 'has_totp' | 'passkeys' | 'restricted'>): boolean =>
  s.restricted === 1 || (isAdminRole(s.role) && s.has_totp === 0 && s.passkeys === 0);

const SESSION_LOOKUP_SQL = `SELECT s.id, s.user_id, s.last_seen_at, s.expires_at, s.restricted, u.role, u.access_email, u.consent_version,
    (u.password_hash IS NOT NULL) AS has_password, (u.totp_secret_enc IS NOT NULL) AS has_totp,
    (SELECT COUNT(*) FROM passkeys p WHERE p.user_id = u.id) AS passkeys
   FROM auth_sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = ? AND s.expires_at > ? AND s.idle_expires_at > ? AND u.status <> 'disabled'`;

/**
 * Session valide du cookie (sans effet de bord), pour les routes publiques qui adaptent leur réponse à une
 * éventuelle session (vérification d'e-mail). null si absente, expirée ou compte désactivé.
 */
export function optionalSession(app: FastifyInstance, request: FastifyRequest): { id: string; userId: number } | null {
  const token = sessionToken(app, request);
  if (!token) return null;
  const iso = app.deps.now().toISOString();
  const s = get<SessionLookup>(app.deps.db, SESSION_LOOKUP_SQL, sha256Hex(token), iso, iso);
  if (!s || !accessEmailMatches(app, request, s.access_email)) return null;
  return { id: s.id, userId: s.user_id };
}

export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('sessionId', null);
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (request, reply) => {
    if (!requiresAuth(request.url, request.routeOptions.url)) return;
    const { db, now } = app.deps;
    const token = sessionToken(app, request);
    if (token) {
      const current = now();
      const iso = current.toISOString();
      const session = get<SessionLookup>(db, SESSION_LOOKUP_SQL, sha256Hex(token), iso, iso);
      if (session) {
        if (!accessEmailMatches(app, request, session.access_email)) {
          accessEmailMismatch(app, request, session.user_id);
          return sendError(reply, 403, 'ACCESS_DENIED', 'Ce compte n’est pas associé à votre identité Cloudflare Access.');
        }
        const restricted = restrictedOf(session);
        request.sessionId = session.id;
        request.user = { id: session.user_id, role: session.role, restricted };
        if (current.getTime() - Date.parse(session.last_seen_at) >= REFRESH_INTERVAL_MS) {
          const idle = Math.min(current.getTime() + SESSION_IDLE_MS, Date.parse(session.expires_at));
          run(
            db,
            'UPDATE auth_sessions SET last_seen_at = ?, idle_expires_at = ? WHERE id = ?',
            iso,
            new Date(idle).toISOString(),
            session.id,
          );
        }
        const route = request.routeOptions.url ?? '';
        if (restricted && !RESTRICTED_ALLOWED.has(`${request.method} ${route}`)) {
          return sendError(
            reply,
            403,
            'FORBIDDEN',
            isAdminRole(session.role)
              ? 'Configurez d’abord la double authentification (obligatoire pour les comptes d’administration).'
              : 'Ajoutez d’abord une passkey (ou un mot de passe) pour pouvoir vous reconnecter.',
          );
        }
        if (session.consent_version !== app.deps.config.legalVersion && !consentAllows(request.method, route)) {
          return sendError(
            reply,
            403,
            'CONSENT_REQUIRED',
            'Acceptez d’abord les conditions d’utilisation et le traitement de vos données de santé.',
          );
        }
        return;
      }
    }
    return sendError(reply, 401, 'UNAUTHORIZED', 'Session absente ou expirée. Veuillez vous reconnecter.');
  });
}

/** Utilisateur authentifié de la requête (garanti sur les routes protégées par le hook d'authentification). */
export function currentUser(request: FastifyRequest): RequestUser {
  if (!request.user) throw unauthorized('Session absente ou expirée. Veuillez vous reconnecter.');
  return request.user;
}

/** Identifiant de l'utilisateur authentifié (à passer explicitement aux services). */
export const userIdOf = (request: FastifyRequest): number => currentUser(request).id;
