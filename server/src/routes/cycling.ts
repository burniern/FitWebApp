/**
 * Objectifs différents les jours d'entraînement et les jours de repos (phase 18) :
 * - GET/PUT /api/cycling : réglage (Profil › Objectifs) et plan calculé ;
 * - GET /api/cycling/days?from=&to= : type et objectifs de chaque jour (Progrès › Nutrition), 92 jours au plus ;
 * - PUT /api/cycling/day { date, type } : type choisi pour un jour (« auto » : retour à la détection).
 * Aucune route à identifiant : tout est lu et écrit pour l'utilisateur de la session.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CyclingResponse, DayPlan } from '../../../shared/types';
import { CYCLING_MAX_GAP_KCAL, MAX_TRAINING_DAYS, MIN_TRAINING_DAYS } from '../../../shared/cycling';
import { transaction } from '../db/index';
import { badRequest } from '../errors';
import { userIdOf } from '../plugins/auth';
import { cyclingState, dayClock, dayPlan, dayPlans, saveCyclingSettings, setDayType } from '../services/cycling';
import { addDaysIso, isoDateSchema } from '../services/dates';

/** Nombre maximal de jours par requête (historique de Progrès › Nutrition : 7 ou 30 jours). */
export const MAX_DAYS_RANGE = 92;
/** Le type d'un jour se choisit de 366 jours en arrière à 31 jours à l'avance. */
const PAST_DAYS = 366;
const FUTURE_DAYS = 31;

const settingsSchema = z
  .object({
    enabled: z.boolean({ error: 'État (activé) obligatoire.' }),
    gap_mode: z.enum(['preset', 'custom'], { error: 'Type d’écart invalide (préréglage ou personnalisé).' }),
    gap_kcal: z
      .number({ error: 'Écart : nombre attendu.' })
      .int('Écart : nombre entier de kcal attendu.')
      .min(0, 'Écart : minimum 0 kcal.')
      .max(CYCLING_MAX_GAP_KCAL, `Écart : maximum ${CYCLING_MAX_GAP_KCAL} kcal.`),
    split: z.enum(['carbs', 'proportional'], { error: 'Répartition invalide (glucides ou proportionnelle).' }),
    training_days_source: z.enum(['program', 'manual'], { error: 'Source des jours d’entraînement invalide.' }),
    training_days_per_week: z
      .number({ error: 'Jours d’entraînement : nombre attendu.' })
      .int('Jours d’entraînement : nombre entier attendu.')
      .min(MIN_TRAINING_DAYS, `Jours d’entraînement : entre ${MIN_TRAINING_DAYS} et ${MAX_TRAINING_DAYS} par semaine.`)
      .max(MAX_TRAINING_DAYS, `Jours d’entraînement : entre ${MIN_TRAINING_DAYS} et ${MAX_TRAINING_DAYS} par semaine.`),
  })
  .strict();

const dayTypeSchema = z
  .object({
    date: isoDateSchema,
    type: z.enum(['training', 'rest', 'auto'], { error: 'Type de jour invalide (entraînement, repos ou automatique).' }),
  })
  .strict();

const rangeSchema = z
  .object({ from: isoDateSchema, to: isoDateSchema })
  .strict()
  .refine((v) => v.from <= v.to, 'La date de début doit précéder la date de fin.')
  .refine((v) => addDaysIso(v.from, MAX_DAYS_RANGE - 1) >= v.to, `Intervalle limité à ${MAX_DAYS_RANGE} jours.`);

export async function cyclingRoutes(app: FastifyInstance): Promise<void> {
  const clockOf = (userId: number) => dayClock(app.deps.db, userId, app.deps.now(), app.deps.config.tz);

  app.get('/api/cycling', async (request): Promise<CyclingResponse> => {
    const userId = userIdOf(request);
    return cyclingState(app.deps.db, userId, clockOf(userId).today);
  });

  app.put('/api/cycling', async (request): Promise<CyclingResponse> => {
    const settings = settingsSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    transaction(db, () => saveCyclingSettings(db, userId, settings, app.deps.now().toISOString()));
    return cyclingState(db, userId, clockOf(userId).today);
  });

  app.get('/api/cycling/days', async (request): Promise<DayPlan[]> => {
    const parsed = rangeSchema.safeParse(request.query ?? {});
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
    const userId = userIdOf(request);
    return dayPlans(app.deps.db, userId, parsed.data.from, parsed.data.to, clockOf(userId));
  });

  app.put('/api/cycling/day', async (request): Promise<DayPlan> => {
    const { date, type } = dayTypeSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    const clock = clockOf(userId);
    if (date < addDaysIso(clock.today, -PAST_DAYS) || date > addDaysIso(clock.today, FUTURE_DAYS)) {
      throw badRequest('Date hors de la période modifiable (un an en arrière, un mois à l’avance).');
    }
    setDayType(db, userId, date, type, app.deps.now().toISOString());
    return dayPlan(db, userId, date, clock);
  });
}
