/**
 * Protection CSRF (docs/SECURITE.md §4), pour toute méthode non sûre (POST, PUT, PATCH, DELETE…) :
 * en-tête `X-FW-Requested-With: fitwebapp` obligatoire, `Origin` (s'il est présent) parmi les origines autorisées,
 * `Sec-Fetch-Site` différent de `cross-site`. Sinon 403 CSRF. Aucun CORS n'est servi.
 *
 * Exemptions : `POST /api/webhooks/stripe` (phase 15) et les routes des Raccourcis `POST /api/shortcuts/*` (phase 21,
 * jeton `Authorization: Bearer`, aucun cookie lu). Webhook, appelé de serveur à serveur par Stripe, sans cookie ni
 * session ; son authenticité est prouvée par la signature HMAC `Stripe-Signature` (routes/webhooks.ts).
 */
import type { FastifyInstance } from 'fastify';
import { sendError } from './errors';

export const CSRF_HEADER = 'x-fw-requested-with';
export const CSRF_VALUE = 'fitwebapp';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
/** Routes exemptées (motif exact de la route atteinte, jamais un préfixe). */
export const CSRF_EXEMPT_ROUTES = new Set([
  'POST /api/webhooks/stripe',
  // Phase 21 : Raccourcis iPhone, authentifiés par jeton `Authorization: Bearer` (aucun cookie lu : une requête
  // forgée par un site tiers ne porte pas le jeton).
  'POST /api/shortcuts/water',
  'POST /api/shortcuts/weight',
  'POST /api/shortcuts/steps',
  'POST /api/shortcuts/wellbeing',
]);

export function registerCsrf(app: FastifyInstance): void {
  const allowed = new Set(app.deps.config.allowedOrigins);
  app.addHook('onRequest', async (request, reply) => {
    if (SAFE_METHODS.has(request.method)) return;
    if (CSRF_EXEMPT_ROUTES.has(`${request.method} ${request.routeOptions.url ?? ''}`)) return;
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
