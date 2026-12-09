import type { FastifyInstance } from 'fastify';
import type { Fast, FastingState } from '../../../shared/types';
import { transaction } from '../db/index';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import {
  deleteFast,
  endFast,
  fastEndSchema,
  fastStartSchema,
  fastUpdateSchema,
  fastingState,
  startFast,
  updateFast,
} from '../services/fasting';
import { userTimeZone } from '../services/preferences';

/** Jeûne intermittent (phase 19) : minuteur, historique, série. Isolation stricte par user_id (404 sinon). */
export async function fastingRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps;

  app.get('/api/fasts', async (request): Promise<FastingState> => {
    const userId = userIdOf(request);
    return fastingState(db, userId, userTimeZone(db, userId, config.tz), app.deps.now());
  });

  app.post('/api/fasts', async (request, reply) => {
    const input = fastStartSchema.parse(request.body);
    const userId = userIdOf(request);
    const { fast, created } = transaction(db, () => startFast(db, userId, input, app.deps.now()));
    return reply.status(created ? 201 : 200).send(fast);
  });

  app.put('/api/fasts/:id', async (request): Promise<Fast> => {
    const { id } = idParamSchema.parse(request.params);
    const patch = fastUpdateSchema.parse(request.body);
    return updateFast(db, userIdOf(request), id, patch, app.deps.now());
  });

  app.post('/api/fasts/:id/end', async (request): Promise<Fast> => {
    const { id } = idParamSchema.parse(request.params);
    const { ended_at } = fastEndSchema.parse(request.body ?? {});
    return endFast(db, userIdOf(request), id, ended_at, app.deps.now());
  });

  app.delete('/api/fasts/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteFast(db, userIdOf(request), id);
    return reply.status(204).send();
  });
}
