import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ReviewSettings, WeeklyReview } from '../../../shared/types';
import { get } from '../db/index';
import { userIdOf } from '../plugins/auth';
import { dayClock } from '../services/cycling';
import { isoDateSchema } from '../services/dates';
import { TIME_RE } from '../services/reminders';
import { defaultReviewStart, getReviewSettings, saveReviewSettings, weeklyReview } from '../services/weeklyReview';

const weekQuerySchema = z.object({ start: isoDateSchema.optional() }).strict();

export const reviewSettingsSchema = z
  .object({
    push_enabled: z.boolean({ error: 'Notification : booléen attendu.' }),
    push_time: z.string({ error: 'Heure obligatoire (HH:MM).' }).regex(TIME_RE, 'Heure invalide (format HH:MM attendu).'),
  })
  .strict();

/** Bilan hebdomadaire (phase 19) : calcul serveur, sans IA ; notification du lundi facultative. */
export async function reviewRoutes(app: FastifyInstance): Promise<void> {
  const { db, config } = app.deps;

  app.get('/api/review/week', async (request): Promise<WeeklyReview> => {
    const { start } = weekQuerySchema.parse(request.query);
    const userId = userIdOf(request);
    const clock = dayClock(db, userId, app.deps.now(), config.tz);
    return weeklyReview(db, userId, start ?? defaultReviewStart(clock.today), clock);
  });

  app.get('/api/review/settings', async (request): Promise<ReviewSettings> => getReviewSettings(db, userIdOf(request)));

  app.put('/api/review/settings', async (request): Promise<ReviewSettings> => {
    const input = reviewSettingsSchema.parse(request.body);
    const userId = userIdOf(request);
    const cur = get<{ last_sent_on: string | null }>(db, 'SELECT last_sent_on FROM review_settings WHERE user_id = ?', userId);
    // Activée le jour même : pas d'envoi immédiat, le premier bilan partira le lundi suivant.
    const clock = dayClock(db, userId, app.deps.now(), config.tz);
    const lastSent = cur?.last_sent_on ?? (input.push_enabled ? clock.today : null);
    saveReviewSettings(db, userId, input, app.deps.now().toISOString(), lastSent);
    return getReviewSettings(db, userId);
  });
}
