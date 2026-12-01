import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MeResponse } from '../../../shared/types';
import { get } from '../db/index';
import { AppError } from '../errors';
import {
  LoginRateLimiter,
  clearSessionCookie,
  createSession,
  deleteSession,
  passwordMatches,
  setSessionCookie,
} from '../plugins/auth';

const GLOBAL_KEY = '*';
const GLOBAL_MAX_FAILURES = 30;

const loginSchema = z.object({
  password: z.string().min(1, 'Le mot de passe est obligatoire.').max(1000),
});

function isOnboarded(app: FastifyInstance): boolean {
  const row = get<{ onboarded: number }>(app.deps.db, 'SELECT onboarded FROM profile WHERE id = 1');
  return row?.onboarded === 1;
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  const limiter = new LoginRateLimiter(app.deps.now);
  // Plafond global (toutes IP confondues) : l'IP vue par le serveur dépend de X-Forwarded-For
  // (trustProxy), qu'un client joignant directement le port pourrait falsifier pour contourner
  // la limite par IP. Borne aussi la mémoire du limiteur par IP.
  const globalLimiter = new LoginRateLimiter(app.deps.now, GLOBAL_MAX_FAILURES);

  app.post('/api/auth/login', async (request, reply): Promise<MeResponse> => {
    const ip = request.ip;
    const retryAfter = Math.max(limiter.retryAfterS(ip), globalLimiter.retryAfterS(GLOBAL_KEY));
    if (retryAfter > 0) {
      reply.header('Retry-After', String(retryAfter));
      const minutes = Math.ceil(retryAfter / 60);
      throw new AppError(
        429,
        'RATE_LIMITED',
        `Trop de tentatives de connexion. Réessayez dans ${minutes} minute${minutes > 1 ? 's' : ''}.`,
      );
    }
    const { password } = loginSchema.parse(request.body ?? {});
    if (!passwordMatches(password, app.deps.config.appPassword)) {
      limiter.fail(ip);
      globalLimiter.fail(GLOBAL_KEY);
      throw new AppError(401, 'UNAUTHORIZED', 'Mot de passe incorrect.');
    }
    limiter.reset(ip);
    const token = createSession(app.deps.db, app.deps.now(), request.headers['user-agent']);
    setSessionCookie(app, request, reply, token);
    return { authenticated: true, onboarded: isOnboarded(app) };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionId) deleteSession(app.deps.db, request.sessionId);
    clearSessionCookie(app, request, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (): Promise<MeResponse> => ({ authenticated: true, onboarded: isOnboarded(app) }));
}
