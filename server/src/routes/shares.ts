import type { FastifyInstance } from 'fastify';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import { motivationOf } from '../services/motivation';
import {
  acceptShare,
  createShare,
  declineShare,
  deleteShare,
  endShare,
  listShares,
  revokeShare,
  shareInputSchema,
  shareUpdateSchema,
  shareViews,
  updateShare,
  sharedMeasurements,
  sharedNutrition,
  sharedOverview,
  sharedRangeSchema,
  sharedTraining,
  sharedWeights,
} from '../services/shares';
import {
  addRecipeToShopping,
  addShoppingItem,
  clearSchema,
  clearShopping,
  deleteShoppingItem,
  fromRecipeSchema,
  listShopping,
  shoppingItemSchema,
  shoppingUpdateSchema,
  updateShoppingItem,
} from '../services/shopping';

/**
 * Partage en lecture seule (propriétaire : /api/shares ; destinataire : /api/shared/:id, **GET seulement**),
 * régularité et badges (/api/motivation), liste de courses manuelle (/api/shopping). Phase 22.
 */
export async function shareRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps;
  const now = () => app.deps.now();

  app.get('/api/shares', async (request) => listShares(db, userIdOf(request), now(), config.tz));
  app.post('/api/shares', async (request, reply) => {
    const input = shareInputSchema.parse(request.body ?? {});
    return reply.status(201).send(createShare(db, userIdOf(request), input, now(), config.tz, request.clientIp));
  });
  app.patch('/api/shares/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return updateShare(db, userIdOf(request), id, shareUpdateSchema.parse(request.body ?? {}), now(), config.tz);
  });
  app.post('/api/shares/:id/revoke', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return revokeShare(db, userIdOf(request), id, now(), config.tz, request.clientIp);
  });
  app.delete('/api/shares/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteShare(db, userIdOf(request), id, now(), config.tz);
    return reply.status(204).send();
  });
  app.get('/api/shares/:id/views', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return shareViews(db, userIdOf(request), id);
  });
  app.post('/api/shares/:id/accept', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return acceptShare(db, userIdOf(request), id, now(), config.tz);
  });
  app.post('/api/shares/:id/decline', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    declineShare(db, userIdOf(request), id, now());
    return reply.status(204).send();
  });
  app.post('/api/shares/:id/end', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    endShare(db, userIdOf(request), id, now());
    return reply.status(204).send();
  });

  // Lecture par le destinataire : partage actif + catégorie vérifiés à chaque requête, consultation journalisée.
  app.get('/api/shared/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return sharedOverview(db, userIdOf(request), id, now(), config.tz);
  });
  app.get('/api/shared/:id/training', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return sharedTraining(db, userIdOf(request), id, now(), config.tz);
  });
  app.get('/api/shared/:id/nutrition', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    const range = sharedRangeSchema.parse(request.query ?? {});
    return sharedNutrition(db, userIdOf(request), id, range, now(), config.tz);
  });
  app.get('/api/shared/:id/weight', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return sharedWeights(db, userIdOf(request), id, now(), config.tz);
  });
  app.get('/api/shared/:id/measurements', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return sharedMeasurements(db, userIdOf(request), id, now(), config.tz);
  });

  // ───────── Régularité et badges ─────────
  app.get('/api/motivation', async (request) => motivationOf(db, userIdOf(request), now(), config.tz));

  // ───────── Liste de courses ─────────
  app.get('/api/shopping/items', async (request) => listShopping(db, userIdOf(request)));
  app.post('/api/shopping/items', async (request, reply) => {
    const input = shoppingItemSchema.parse(request.body ?? {});
    return reply.status(201).send(addShoppingItem(db, userIdOf(request), input, now()));
  });
  app.patch('/api/shopping/items/:id', async (request) => {
    const { id } = idParamSchema.parse(request.params);
    return updateShoppingItem(db, userIdOf(request), id, shoppingUpdateSchema.parse(request.body ?? {}));
  });
  app.delete('/api/shopping/items/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteShoppingItem(db, userIdOf(request), id);
    return reply.status(204).send();
  });
  app.post('/api/shopping/clear', async (request, reply) => {
    const { checked_only } = clearSchema.parse(request.body ?? {});
    clearShopping(db, userIdOf(request), checked_only);
    return reply.status(204).send();
  });
  app.post('/api/shopping/from-recipe', async (request, reply) => {
    const input = fromRecipeSchema.parse(request.body ?? {});
    return reply.status(201).send(addRecipeToShopping(db, userIdOf(request), input, now()));
  });
}
