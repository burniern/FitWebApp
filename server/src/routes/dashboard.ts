import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Dashboard } from '../../../shared/types';
import { all, get, type Db } from '../db/index';
import { userIdOf } from '../plugins/auth';
import { isoDateSchema, localDate } from '../services/dates';
import { dayTotals, listEntries, listWater, mealTotals } from '../services/diary';
import { cardioDay } from '../services/cardio';
import { getPreferences, userTimeZone } from '../services/preferences';
import { effectiveTargets, latestWeight } from '../services/profile';
import { nextProgramDay } from '../services/programs';
import { workoutSummary, type WorkoutRow } from '../services/workouts';

const querySchema = z.object({ date: isoDateSchema.optional() });

const DAY_MS = 86_400_000;

/** 'YYYY-MM-DD' ± n jours. */
export function addDays(date: string, n: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Lundi de la semaine ISO contenant `date`. */
function mondayOf(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = dimanche
  return addDays(date, -((dow + 6) % 7));
}

/** Variation de poids : dernière pesée − pesée la plus récente datant d'au moins 7 jours avant celle-ci. */
function weightTrend(db: Db, userId: number, latest: { date: string; weight_kg: number } | undefined): number | null {
  if (!latest) return null;
  const ref = get<{ weight_kg: number }>(
    db,
    'SELECT weight_kg FROM weights WHERE user_id = ? AND date <= ? ORDER BY date DESC LIMIT 1',
    userId,
    addDays(latest.date, -7),
  );
  return ref ? Math.round((latest.weight_kg - ref.weight_kg) * 100) / 100 : null;
}

/**
 * Jour d'entraînement (phase 18, docs/DECISIONS.md) : séance de musculation terminée ou en cours commencée ce jour
 * local, séance de cardio ce jour-là, ou rappel d'entraînement **activé** pour ce jour de la semaine (séance prévue).
 */
export function isTrainingDay(db: Db, userId: number, date: string, tz: string, hasCardio: boolean): boolean {
  if (hasCardio) return true;
  const started = all<{ started_at: string }>(
    db,
    "SELECT started_at FROM workouts WHERE user_id = ? AND status IN ('done', 'active') AND started_at >= ? AND started_at < ?",
    userId,
    addDays(date, -1),
    addDays(date, 2),
  );
  if (started.some((w) => {
    const d = new Date(w.started_at);
    return !Number.isNaN(d.getTime()) && localDate(d, tz) === date;
  })) {
    return true;
  }
  const dow = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1; // 1 = lundi … 7 = dimanche
  return all<{ days: string }>(db, "SELECT days FROM reminders WHERE user_id = ? AND kind = 'workout' AND enabled = 1", userId).some((r) => {
    try {
      const days: unknown = JSON.parse(r.days);
      return Array.isArray(days) && days.includes(dow);
    } catch {
      return false;
    }
  });
}

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/dashboard', async (request): Promise<Dashboard> => {
    const { date: requested } = querySchema.parse(request.query ?? {});
    const { db, config } = app.deps;
    const userId = userIdOf(request);
    // Jour et semaine dans le fuseau de l'utilisateur (préférences).
    const tz = userTimeZone(db, userId, config.tz);
    const date = requested ?? localDate(app.deps.now(), tz);
    const latest = latestWeight(db, userId, date);
    const entries = listEntries(db, userId, date);

    const active = get<WorkoutRow>(
      db,
      "SELECT * FROM workouts WHERE user_id = ? AND status = 'active' ORDER BY started_at DESC, updated_at DESC LIMIT 1",
      userId,
    );

    // Séances terminées de la semaine (lundi → dimanche, dates locales). Marge d'un jour pour le fuseau.
    const monday = mondayOf(date);
    const sunday = addDays(monday, 6);
    const candidates = all<{ started_at: string }>(
      db,
      "SELECT started_at FROM workouts WHERE user_id = ? AND status = 'done' AND started_at >= ? AND started_at < ?",
      userId,
      addDays(monday, -1),
      addDays(sunday, 2),
    );
    const workoutsThisWeek = candidates.filter((w) => {
      const d = new Date(w.started_at);
      if (Number.isNaN(d.getTime())) return false;
      const local = localDate(d, tz);
      return local >= monday && local <= sunday;
    }).length;
    const cardio = cardioDay(db, userId, date, getPreferences(db, userId, config.tz).activity_to_target);

    return {
      date,
      targets: effectiveTargets(db, userId, date),
      totals: dayTotals(entries, listWater(db, userId, date)),
      by_meal: mealTotals(db, userId, entries),
      latest_weight: latest ?? null,
      weight_trend_7d_kg: weightTrend(db, userId, latest),
      active_workout: active ? workoutSummary(db, active) : null,
      next_program_day: nextProgramDay(db, userId),
      workouts_this_week: workoutsThisWeek,
      training_day: isTrainingDay(db, userId, date, tz, cardio.sessions.length > 0),
      cardio,
    };
  });
}
