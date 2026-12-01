import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Dashboard, ProgramDay, WorkoutSummary } from '../../../shared/types';
import { all, get, type Db } from '../db/index';
import { isoDateSchema, localDate } from '../services/dates';
import { totalsForDate } from '../services/diary';
import { effectiveTargets, latestWeight } from '../services/profile';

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

interface WorkoutRow {
  id: string;
  name: string;
  status: 'active' | 'done';
  started_at: string;
  ended_at: string | null;
}

function workoutSummary(db: Db, w: WorkoutRow): WorkoutSummary {
  const s = get<{ exercise_count: number; set_count: number; volume_kg: number | null }>(
    db,
    `SELECT COUNT(DISTINCT exercise_id) AS exercise_count,
            SUM(CASE WHEN done = 1 THEN 1 ELSE 0 END) AS set_count,
            SUM(CASE WHEN done = 1 AND is_warmup = 0 THEN COALESCE(reps, 0) * COALESCE(weight_kg, 0) ELSE 0 END) AS volume_kg
       FROM workout_sets WHERE workout_id = ?`,
    w.id,
  );
  const start = Date.parse(w.started_at);
  const end = w.ended_at ? Date.parse(w.ended_at) : NaN;
  return {
    id: w.id,
    name: w.name,
    status: w.status,
    started_at: w.started_at,
    ended_at: w.ended_at,
    duration_s: Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, Math.round((end - start) / 1000)) : null,
    exercise_count: s?.exercise_count ?? 0,
    set_count: s?.set_count ?? 0,
    volume_kg: Math.round((s?.volume_kg ?? 0) * 100) / 100,
    new_records: 0,
  };
}

function nextProgramDay(db: Db): Dashboard['next_program_day'] {
  const p = get<{ id: number; name: string; days: string; next_day_index: number }>(
    db,
    'SELECT id, name, days, next_day_index FROM programs WHERE active = 1 ORDER BY updated_at DESC LIMIT 1',
  );
  if (!p) return null;
  let days: ProgramDay[] = [];
  try {
    const v = JSON.parse(p.days) as unknown;
    if (Array.isArray(v)) days = v as ProgramDay[];
  } catch {
    days = [];
  }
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
      "SELECT id, name, status, started_at, ended_at FROM workouts WHERE status = 'active' ORDER BY started_at DESC LIMIT 1",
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
