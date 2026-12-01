import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MeResponse } from '../../../shared/types';
import { AppError } from '../errors';
import {
  LoginRateLimiter,
  clearSessionCookie,
  createSession,
  currentUser,
  deleteSession,
  passwordMatches,
  setSessionCookie,
} from '../plugins/auth';
import { buildMe, LEGACY_USER_ID } from '../services/users';

const GLOBAL_KEY = '*';
const GLOBAL_MAX_FAILURES = 30;

/**
 * TEMPORAIRE (phase 7, étape 1) : connexion par APP_PASSWORD, qui ouvre une session de l'utilisateur n° 1
 * (propriétaire des données mono-utilisateur). Sera remplacée par la connexion par compte (passkey,
 * mot de passe + TOTP). `username` est accepté et ignoré pour rester compatible avec `LoginRequest`.
 */
const loginSchema = z.object({
  username: z.string().max(100).optional(),
  password: z.string().min(1, 'Le mot de passe est obligatoire.').max(1000),
});

/** Méthode enregistrée pour les sessions ouvertes par APP_PASSWORD (temporaire). */
export const LEGACY_AUTH_METHOD = 'app_password';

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
    const token = createSession(app.deps.db, app.deps.now(), {
      userId: LEGACY_USER_ID,
      authMethod: LEGACY_AUTH_METHOD,
      userAgent: request.headers['user-agent'],
      ip,
    });
    setSessionCookie(app, request, reply, token);
    return buildMe(app.deps, LEGACY_USER_ID, null);
  });

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.sessionId) deleteSession(app.deps.db, request.sessionId);
    clearSessionCookie(app, request, reply);
    return { ok: true };
  });

  app.get('/api/auth/me', async (request): Promise<MeResponse> =>
    buildMe(app.deps, currentUser(request).id, request.sessionId),
  );
}
