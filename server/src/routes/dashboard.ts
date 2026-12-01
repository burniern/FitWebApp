import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Dashboard } from '../../../shared/types';
import { all, get, type Db } from '../db/index';
import { isoDateSchema, localDate } from '../services/dates';
import { totalsForDate } from '../services/diary';
import { effectiveTargets, latestWeight } from '../services/profile';
import { parseDays } from '../services/programs';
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
function weightTrend(db: Db, latest: { date: string; weight_kg: number } | undefined): number | null {
  if (!latest) return null;
  const ref = get<{ weight_kg: number }>(
    db,
    'SELECT weight_kg FROM weights WHERE date <= ? ORDER BY date DESC LIMIT 1',
    addDays(latest.date, -7),
  );
  return ref ? Math.round((latest.weight_kg - ref.weight_kg) * 100) / 100 : null;
}

function nextProgramDay(db: Db): Dashboard['next_program_day'] {
  const p = get<{ id: number; name: string; days: string; next_day_index: number }>(
    db,
    'SELECT id, name, days, next_day_index FROM programs WHERE active = 1 ORDER BY updated_at DESC LIMIT 1',
  );
  if (!p) return null;
  const days = parseDays(p.days);
  if (days.length === 0) return null;
  const idx = ((p.next_day_index % days.length) + days.length) % days.length;
  return { program_id: p.id, program_name: p.name, day_index: idx, day_name: days[idx]?.name ?? `Jour ${idx + 1}` };
}

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/dashboard', async (request): Promise<Dashboard> => {
    const { date: requested } = querySchema.parse(request.query ?? {});
    const { db, config } = app.deps;
    const date = requested ?? localDate(app.deps.now(), config.tz);
    const latest = latestWeight(db, date);

    const active = get<WorkoutRow>(
      db,
      "SELECT * FROM workouts WHERE status = 'active' ORDER BY started_at DESC, updated_at DESC LIMIT 1",
    );

    // Séances terminées de la semaine (lundi → dimanche, dates locales). Marge d'un jour pour le fuseau.
    const monday = mondayOf(date);
    const sunday = addDays(monday, 6);
    const candidates = all<{ started_at: string }>(
      db,
      "SELECT started_at FROM workouts WHERE status = 'done' AND started_at >= ? AND started_at < ?",
      addDays(monday, -1),
      addDays(sunday, 2),
    );
    const workoutsThisWeek = candidates.filter((w) => {
      const d = new Date(w.started_at);
      if (Number.isNaN(d.getTime())) return false;
      const local = localDate(d, config.tz);
      return local >= monday && local <= sunday;
    }).length;

    return {
      date,
      targets: effectiveTargets(db, date),
      totals: totalsForDate(db, date),
      latest_weight: latest ?? null,
      weight_trend_7d_kg: weightTrend(db, latest),
      active_workout: active ? workoutSummary(db, active) : null,
      next_program_day: nextProgramDay(db),
      workouts_this_week: workoutsThisWeek,
    };
  });
}
