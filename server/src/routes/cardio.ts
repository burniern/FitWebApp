import type { FastifyInstance } from 'fastify';
import type { CardioSession, CardioStats } from '../../../shared/types';
import { transaction } from '../db/index';
import { userIdOf } from '../plugins/auth';
import {
  cardioInputSchema,
  cardioListQuerySchema,
  cardioNotFound,
  cardioOwner,
  cardioRecordsBeaten,
  cardioStats,
  cardioStatsQuerySchema,
  deleteCardio,
  getCardio,
  listCardio,
  upsertCardio,
} from '../services/cardio';
import { localDate } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import { uuidParamSchema } from '../services/trainingSchemas';

/** Cardio (phase 18) : séances de l'utilisateur uniquement ; séance d'autrui → 404. */
export async function cardioRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.get('/api/cardio', async (request): Promise<CardioSession[]> => {
    const q = cardioListQuerySchema.parse(request.query ?? {});
    return listCardio(db, userIdOf(request), q);
  });

  app.get('/api/cardio/stats', async (request): Promise<CardioStats> => {
    const q = cardioStatsQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    const today = localDate(app.deps.now(), userTimeZone(db, userId, app.deps.config.tz));
    return cardioStats(db, userId, today, q);
  });

  app.get('/api/cardio/:id', async (request): Promise<CardioSession> => {
    const { id } = uuidParamSchema.parse(request.params);
    const s = getCardio(db, userIdOf(request), id);
    if (!s) throw cardioNotFound();
    return s;
  });

  /** Upsert idempotent (file hors ligne) : renvoie la séance et les records qu'elle bat. */
  app.put('/api/cardio/:id', async (request): Promise<CardioSession> => {
    const { id } = uuidParamSchema.parse(request.params);
    const input = cardioInputSchema.parse(request.body);
    const userId = userIdOf(request);
    const tz = userTimeZone(db, userId, app.deps.config.tz);
    return transaction(db, () => {
      const owner = cardioOwner(db, id);
      if (owner !== undefined && owner !== userId) throw cardioNotFound();
      const saved = upsertCardio(db, userId, id, input, tz, app.deps.now().toISOString());
      return { ...saved, new_records: cardioRecordsBeaten(db, userId, saved) };
    });
  });

  app.delete('/api/cardio/:id', async (request, reply) => {
    const { id } = uuidParamSchema.parse(request.params);
    if (!deleteCardio(db, userIdOf(request), id)) throw cardioNotFound();
    return reply.status(204).send();
  });
}
