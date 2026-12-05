/**
 * Soutien (phase 15, docs/DONS.md) : « Mon soutien » de l'utilisateur connecté et lien Stripe personnel.
 * - GET /api/support : statut, date d'expiration, SES dons uniquement (filtre `user_id` de la session), transparence
 *   des coûts du mois (agrégats anonymes : aucun montant individuel d'autrui).
 * - POST /api/support/stripe-link : lien Payment Link + `client_reference_id` opaque (jeton 256 bits, SHA-256 seul
 *   en base, 24 h). 404 si le webhook ou le lien Stripe n'est pas configuré. 20 liens / h par compte.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { StripeLinkResponse, SupportOverview } from '../../../shared/types';
import { AppError } from '../errors';
import { currentUser } from '../plugins/auth';
import { createStripeRef, stripeAutoEnabled, stripeLinkUrl, stripeLinkWithRef, supportOverview } from '../services/donations';
import { SlidingWindowLimiter } from '../services/memoryLimiter';
import { rateLimitedError } from '../services/rateLimit';

const emptySchema = z.object({}).strict();

export async function supportRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const links = new SlidingWindowLimiter(20, 60 * 60_000);

  app.get('/api/support', async (request): Promise<SupportOverview> => {
    const user = currentUser(request);
    return supportOverview(db, app.deps.config, user.id, app.deps.now());
  });

  app.post('/api/support/stripe-link', async (request, reply): Promise<StripeLinkResponse> => {
    emptySchema.parse(request.body ?? {});
    const user = currentUser(request);
    const base = stripeLinkUrl(db, app.deps.config);
    if (!stripeAutoEnabled(db, app.deps.config) || base === null) {
      throw new AppError(404, 'NOT_FOUND', 'Le don par carte n’est pas configuré.');
    }
    const now = app.deps.now();
    const wait = links.hit(String(user.id), now.getTime());
    if (wait > 0) {
      reply.header('Retry-After', String(wait));
      throw rateLimitedError(wait);
    }
    const { token, expiresAt } = createStripeRef(db, user.id, now);
    return { url: stripeLinkWithRef(base, token), expires_at: expiresAt };
  });
}
