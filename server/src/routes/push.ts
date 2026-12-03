import type { FastifyInstance } from 'fastify';
import { getMeta, run, transaction } from '../db/index';
import { AppError } from '../errors';
import { userIdOf } from '../plugins/auth';
import { t } from '../services/i18n';
import { getPreferences } from '../services/preferences';
import {
  countSubscriptions,
  deleteSubscription,
  REMINDER_OPTIONS,
  sendToUser,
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
  const langOf = (userId: number) => getPreferences(db, userId, app.deps.config.tz).locale;

  app.get('/api/push/vapid-key', async (): Promise<{ publicKey: string }> => {
    const publicKey = app.deps.config.vapidPublicKey ?? getMeta(db, 'vapid_public_key');
    if (!publicKey) throw pushDisabled('Notifications non configurées (clé VAPID absente).');
    return { publicKey };
  });

  app.post('/api/push/subscribe', async (request, reply) => {
    const input = subscriptionSchema.parse(request.body);
    const ua = request.headers['user-agent'];
    upsertSubscription(db, userIdOf(request), input, typeof ua === 'string' ? ua.slice(0, 300) : null, app.deps.now().toISOString());
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/push/unsubscribe', async (request, reply) => {
    const { endpoint } = unsubscribeSchema.parse(request.body);
    deleteSubscription(db, userIdOf(request), endpoint);
    return reply.status(204).send();
  });

  app.post('/api/push/test', async (request): Promise<{ sent: number; failed: number }> => {
    const push = app.deps.push;
    if (!push) throw pushDisabled('Notifications non configurées sur le serveur.');
    const userId = userIdOf(request);
    if (countSubscriptions(db, userId) === 0) throw pushDisabled('Aucun appareil abonné aux notifications');
    const lang = langOf(userId);
    const payload: PushPayload = { title: t(lang, 'push.test.title'), body: t(lang, 'push.test.body'), tag: 'test', url: '/' };
    return sendToUser(db, push, userId, payload, REMINDER_OPTIONS, (msg, extra) => request.log.warn(extra ?? {}, msg));
  });

  app.post('/api/push/rest-timer', async (request): Promise<{ fire_at: string }> => {
    const input = restTimerSchema.parse(request.body);
    const fireAt = new Date(app.deps.now().getTime() + input.seconds * 1000).toISOString();
    const lang = langOf(userIdOf(request));
    const payload: PushPayload & { exercise_name: string | null } = {
      title: t(lang, 'push.rest.title'),
      body: input.exercise_name ? t(lang, 'push.rest.body_exercise', { exercise: input.exercise_name }) : t(lang, 'push.rest.body'),
      tag: 'rest-timer',
      url: '/entrainement/seance',
      exercise_name: input.exercise_name ?? null,
    };
    const userId = userIdOf(request);
    // Un seul minuteur par utilisateur : le précédent est remplacé.
    transaction(db, () => {
      run(db, 'DELETE FROM scheduled_pushes WHERE kind = ? AND user_id = ?', REST_TIMER_KIND, userId);
      run(
        db,
        'INSERT INTO scheduled_pushes (user_id, kind, fire_at, payload, sent) VALUES (?, ?, ?, ?, 0)',
        userId,
        REST_TIMER_KIND,
        fireAt,
        JSON.stringify(payload),
      );
    });
    return { fire_at: fireAt };
  });

  app.delete('/api/push/rest-timer', async (request, reply) => {
    run(db, 'DELETE FROM scheduled_pushes WHERE kind = ? AND user_id = ?', REST_TIMER_KIND, userIdOf(request));
    return reply.status(204).send();
  });
}
