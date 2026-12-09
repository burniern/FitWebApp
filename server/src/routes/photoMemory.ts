import type { FastifyInstance } from 'fastify';
import type { PhotoLearnResponse, PhotoMemoryEntry } from '../../../shared/types';
import { transaction } from '../db/index';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import { clearMemory, deleteMemory, learnCorrections, listMemory, photoLearnSchema } from '../services/photoMemory';

/** Mémoire des corrections photo (phase 19) : apprentissage, consultation et suppression depuis le profil. */
export async function photoMemoryRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.get('/api/photo-memory', async (request): Promise<PhotoMemoryEntry[]> => listMemory(db, userIdOf(request)));

  app.post('/api/photo-memory/learn', async (request): Promise<PhotoLearnResponse> => {
    const { items } = photoLearnSchema.parse(request.body);
    const userId = userIdOf(request);
    return transaction(db, () => learnCorrections(db, userId, items, app.deps.now().toISOString()));
  });

  app.delete('/api/photo-memory/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    deleteMemory(db, userIdOf(request), id);
    return reply.status(204).send();
  });

  app.delete('/api/photo-memory', async (request, reply) => {
    clearMemory(db, userIdOf(request));
    return reply.status(204).send();
  });
}
