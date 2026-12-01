import type { FastifyInstance } from 'fastify';
import { run, transaction } from '../db/index';
import { restTimerSchema } from '../services/trainingSchemas';

export const REST_TIMER_KIND = 'rest_timer';

/**
 * Minuteur de repos : stockage de la notification programmée (une seule ligne `rest_timer`).
 * L'envoi effectif est assuré par le planificateur Web Push (phase 5).
 */
export async function pushRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.post('/api/push/rest-timer', async (request): Promise<{ fire_at: string }> => {
    const input = restTimerSchema.parse(request.body);
    const fireAt = new Date(app.deps.now().getTime() + input.seconds * 1000).toISOString();
    const payload = {
      title: 'Repos terminé',
      body: input.exercise_name ? `C’est reparti : ${input.exercise_name}` : 'C’est reparti pour la série suivante !',
      tag: 'rest-timer',
      url: '/entrainement/seance',
      exercise_name: input.exercise_name ?? null,
    };
    transaction(db, () => {
      run(db, 'DELETE FROM scheduled_pushes WHERE kind = ?', REST_TIMER_KIND);
      run(
        db,
        'INSERT INTO scheduled_pushes (kind, fire_at, payload, sent) VALUES (?, ?, ?, 0)',
        REST_TIMER_KIND,
        fireAt,
        JSON.stringify(payload),
      );
    });
    return { fire_at: fireAt };
  });

  app.delete('/api/push/rest-timer', async (_request, reply) => {
    run(db, 'DELETE FROM scheduled_pushes WHERE kind = ?', REST_TIMER_KIND);
    return reply.status(204).send();
  });
}
