import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { get, run, type Db } from '../db/index';
import { sendError } from './errors';

export const SESSION_COOKIE = 'fw_session';
export const SESSION_MAX_AGE_S = 180 * 24 * 60 * 60;
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_S * 1000;
/** La prolongation glissante n'écrit en base qu'une fois par jour au plus. */
const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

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
    maxAge: SESSION_MAX_AGE_S,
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

/** Crée une session, renvoie le jeton en clair (seul son sha256 est stocké). */
export function createSession(db: Db, now: Date, userAgent: string | undefined): string {
  const token = randomBytes(32).toString('base64url');
  const iso = now.toISOString();
  run(
    db,
    'INSERT INTO auth_sessions (id, created_at, expires_at, last_seen_at, user_agent) VALUES (?, ?, ?, ?, ?)',
    sha256Hex(token),
    iso,
    new Date(now.getTime() + SESSION_MAX_AGE_MS).toISOString(),
    iso,
    userAgent?.slice(0, 300) ?? null,
  );
  run(db, 'DELETE FROM auth_sessions WHERE expires_at <= ?', iso);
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

/**
 * Authentification par cookie de session : toute route /api/* (sauf santé et connexion) et /media/*
 * exige une session valide, sinon 401 UNAUTHORIZED. Prolongation glissante au plus une fois par jour.
 */
export function registerAuth(app: FastifyInstance): void {
  app.decorateRequest('sessionId', null);

  app.addHook('onRequest', async (request, reply) => {
    if (!requiresAuth(request.url, request.routeOptions.url)) return;
    const { db, now } = app.deps;
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      const id = sha256Hex(token);
      const current = now();
      const session = get<{ id: string; expires_at: string; last_seen_at: string }>(
        db,
        'SELECT id, expires_at, last_seen_at FROM auth_sessions WHERE id = ? AND expires_at > ?',
        id,
        current.toISOString(),
      );
      if (session) {
        request.sessionId = session.id;
        if (current.getTime() - Date.parse(session.last_seen_at) >= REFRESH_INTERVAL_MS) {
          run(
            db,
            'UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?',
            current.toISOString(),
            new Date(current.getTime() + SESSION_MAX_AGE_MS).toISOString(),
            session.id,
          );
          setSessionCookie(app, request, reply, token);
        }
        return;
      }
    }
    return sendError(reply, 401, 'UNAUTHORIZED', 'Session absente ou expirée. Veuillez vous reconnecter.');
  });
}
