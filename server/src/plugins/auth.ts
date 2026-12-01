import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { get, run, type Db } from '../db/index';
import { unauthorized } from '../errors';
import type { RequestUser } from '../types';
import { sendError } from './errors';

export const SESSION_COOKIE = 'fw_session';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Expiration absolue d'une session (docs/SECURITE.md §3). */
export const SESSION_ABSOLUTE_MS = 90 * DAY_MS;
/** Expiration d'inactivité, prolongée à l'usage (sans dépasser l'expiration absolue). */
export const SESSION_IDLE_MS = 30 * DAY_MS;
/** La prolongation glissante n'écrit en base qu'une fois par jour au plus. */
const REFRESH_INTERVAL_MS = DAY_MS;

/** Routes accessibles sans session. */
const PUBLIC_PATHS = new Set(['/api/health', '/api/auth/login']);

export const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();
export const sha256Hex = (value: string): string => sha256(value).toString('hex');

/** Comparaison en temps constant (les deux empreintes ont toujours 32 octets). */
export function passwordMatches(candidate: string, expected: string): boolean {
  return timingSafeEqual(sha256(candidate), sha256(expected));
}

function pathOf(url: string): string {
  const q = url.indexOf('?');
  return q === -1 ? url : url.slice(0, q);
}

function isProtectedPath(path: string): boolean {
  if (PUBLIC_PATHS.has(path)) return false;
  return path === '/api' || path.startsWith('/api/') || path === '/media' || path.startsWith('/media/');
}

/**
 * Le routeur décode les « %xx » du chemin (`/%61pi/profile` atteint `/api/profile`) : la décision porte sur le
 * chemin décodé et, s'il est connu, sur le motif de la route atteinte. Chemin indécodable → session exigée.
 */
export function requiresAuth(url: string, routePattern?: string): boolean {
  if (routePattern !== undefined && isProtectedPath(routePattern)) return true;
  const raw = pathOf(url);
  let path: string;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return true;
  }
  return isProtectedPath(raw) || isProtectedPath(path);
}

export function isSecureRequest(app: FastifyInstance, request: FastifyRequest): boolean {
  const mode = app.deps.config.cookieSecure;
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  return request.protocol === 'https'; // trustProxy : tient compte de X-Forwarded-Proto
}

export function setSessionCookie(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply, token: string) {
  reply.setCookie(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_ABSOLUTE_MS / 1000,
    secure: isSecureRequest(app, request),
  });
}

export function clearSessionCookie(app: FastifyInstance, request: FastifyRequest, reply: FastifyReply) {
  reply.clearCookie(SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/',
    secure: isSecureRequest(app, request),
  });
}

export interface NewSession {
  userId: number;
  authMethod: string;
  userAgent?: string | undefined;
  ip?: string | null;
  restricted?: boolean;
}

/** Crée une session pour un utilisateur, renvoie le jeton en clair (seul son sha256 est stocké). */
export function createSession(db: Db, now: Date, s: NewSession): string {
  const token = randomBytes(32).toString('base64url');
  const iso = now.toISOString();
  run(
    db,
    `INSERT INTO auth_sessions (id, public_id, user_id, created_at, last_seen_at, expires_at, idle_expires_at, ip,
       user_agent, auth_method, reauth_at, restricted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    sha256Hex(token),
    randomBytes(16).toString('base64url'),
    s.userId,
    iso,
    iso,
    new Date(now.getTime() + SESSION_ABSOLUTE_MS).toISOString(),
    new Date(now.getTime() + SESSION_IDLE_MS).toISOString(),
    s.ip?.slice(0, 64) ?? null,
    s.userAgent?.slice(0, 300) ?? null,
    s.authMethod,
    s.restricted ? 1 : 0,
  );
  run(db, 'DELETE FROM auth_sessions WHERE expires_at <= ? OR idle_expires_at <= ?', iso, iso);
  return token;
}

export function deleteSession(db: Db, sessionId: string): void {
  run(db, 'DELETE FROM auth_sessions WHERE id = ?', sessionId);
}

/** Limitation des échecs de connexion : `max` échecs par fenêtre glissante, par IP. */
export class LoginRateLimiter {
  private failures = new Map<string, number[]>();
  constructor(
    private readonly now: () => Date,
    readonly max = 5,
    readonly windowMs = 15 * 60 * 1000,
  ) {}

  private recent(ip: string): number[] {
    const t = this.now().getTime();
    const list = (this.failures.get(ip) ?? []).filter((ts) => t - ts < this.windowMs);
    if (list.length) this.failures.set(ip, list);
    else this.failures.delete(ip);
    return list;
  }

  /** Secondes avant de pouvoir réessayer, 0 si autorisé. */
  retryAfterS(ip: string): number {
    const list = this.recent(ip);
    if (list.length < this.max) return 0;
    const oldest = list[list.length - this.max]!;
    return Math.max(1, Math.ceil((oldest + this.windowMs - this.now().getTime()) / 1000));
  }

  fail(ip: string): void {
    const list = this.recent(ip);
    list.push(this.now().getTime());
    this.failures.set(ip, list);
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }
}

interface SessionLookup {
  id: string;
  user_id: number;
  last_seen_at: string;
  expires_at: string;
  restricted: number;
  role: 'admin' | 'user';
}

/**
 * Authentification par cookie de session : toute route /api/* (sauf santé et connexion) et /media/*
 * exige une session valide d'un utilisateur non désactivé, sinon 401 UNAUTHORIZED. La session résolue
 * fournit `request.user` ({ id, role, restricted }) : le rôle est toujours lu en base, jamais dans la requête.
 * Prolongation glissante de l'expiration d'inactivité au plus une fois par jour, bornée par l'expiration absolue.
 */
export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('sessionId', null);
  app.decorateRequest('user', null);

  app.addHook('onRequest', async (request, reply) => {
    if (!requiresAuth(request.url, request.routeOptions.url)) return;
    const { db, now } = app.deps;
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      const current = now();
      const iso = current.toISOString();
      const session = get<SessionLookup>(
        db,
        `SELECT s.id, s.user_id, s.last_seen_at, s.expires_at, s.restricted, u.role
           FROM auth_sessions s JOIN users u ON u.id = s.user_id
          WHERE s.id = ? AND s.expires_at > ? AND s.idle_expires_at > ? AND u.status <> 'disabled'`,
        sha256Hex(token),
        iso,
        iso,
      );
      if (session) {
        request.sessionId = session.id;
        request.user = { id: session.user_id, role: session.role, restricted: session.restricted === 1 };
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
