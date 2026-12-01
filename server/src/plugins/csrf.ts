/**
 * Protection CSRF (docs/SECURITE.md §4), pour toute méthode non sûre (POST, PUT, PATCH, DELETE…) :
 * en-tête `X-FW-Requested-With: fitwebapp` obligatoire, `Origin` (s'il est présent) parmi les origines autorisées,
 * `Sec-Fetch-Site` différent de `cross-site`. Sinon 403 CSRF. Aucun CORS n'est servi.
 */
import type { FastifyInstance } from 'fastify';
import { sendError } from './errors';

export const CSRF_HEADER = 'x-fw-requested-with';
export const CSRF_VALUE = 'fitwebapp';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function registerCsrf(app: FastifyInstance): void {
  const allowed = new Set(app.deps.config.allowedOrigins);
  app.addHook('onRequest', async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return;
    const marker = request.headers[CSRF_HEADER];
    const origin = request.headers.origin;
    const site = request.headers['sec-fetch-site'];
    const ok =
      marker === CSRF_VALUE &&
      (origin === undefined || allowed.has(origin)) &&
      (site === undefined || site !== 'cross-site');
    if (!ok) {
      return sendError(reply, 403, 'CSRF', 'Requête refusée par la protection anti-falsification (CSRF).');
    }
  });
}
