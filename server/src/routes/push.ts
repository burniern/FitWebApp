import type { FastifyInstance } from 'fastify';
import { getMeta, run, transaction } from '../db/index';
import { AppError } from '../errors';
import {
  countSubscriptions,
  deleteSubscription,
  REMINDER_OPTIONS,
  sendToAll,
  subscriptionSchema,
  unsubscribeSchema,
  upsertSubscription,
  type PushPayload,
} from '../services/push';
import { restTimerSchema } from '../services/trainingSchemas';

export const REST_TIMER_KIND = 'rest_timer';

const pushDisabled = (message: string) => new AppError(503, 'PUSH_DISABLED', message);

/**
 * Web Push : clé publique VAPID, abonnements, notification de test, minuteur de repos
 * (stocké dans `scheduled_pushes`, envoyé par le planificateur).
 */
export async function pushRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  app.get('/api/push/vapid-key', async (): Promise<{ publicKey: string }> => {
    const publicKey = app.deps.config.vapidPublicKey ?? getMeta(db, 'vapid_public_key');
    if (!publicKey) throw pushDisabled('Notifications non configurées (clé VAPID absente).');
    return { publicKey };
  });

  app.post('/api/push/subscribe', async (request, reply) => {
    const input = subscriptionSchema.parse(request.body);
    const ua = request.headers['user-agent'];
    upsertSubscription(db, input, typeof ua === 'string' ? ua.slice(0, 300) : null, app.deps.now().toISOString());
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/push/unsubscribe', async (request, reply) => {
    const { endpoint } = unsubscribeSchema.parse(request.body);
    deleteSubscription(db, endpoint);
    return reply.status(204).send();
  });

  app.post('/api/push/test', async (request): Promise<{ sent: number; failed: number }> => {
    const push = app.deps.push;
    if (!push) throw pushDisabled('Notifications non configurées sur le serveur.');
    if (countSubscriptions(db) === 0) throw pushDisabled('Aucun appareil abonné aux notifications');
    const payload: PushPayload = { title: 'FitWebApp', body: 'Notifications activées ✅', tag: 'test', url: '/' };
    return sendToAll(db, push, payload, REMINDER_OPTIONS, (msg, extra) => request.log.warn(extra ?? {}, msg));
  });

  app.post('/api/push/rest-timer', async (request): Promise<{ fire_at: string }> => {
    const input = restTimerSchema.parse(request.body);
    const fireAt = new Date(app.deps.now().getTime() + input.seconds * 1000).toISOString();
    const payload: PushPayload & { exercise_name: string | null } = {
      title: 'Repos terminé 💪',
      body: input.exercise_name ? `Place à la série suivante : ${input.exercise_name}` : 'Place à la série suivante !',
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
