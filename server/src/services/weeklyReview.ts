/**
 * Bilan hebdomadaire (phase 19) : semaine du lundi au dimanche dans le fuseau de l'utilisateur.
 * Moyennes énergie et macros (jours saisis) par rapport aux objectifs du jour (jours d'entraînement / de repos
 * compris), jours dans la cible (±10 %), régularité de saisie, eau, poids, séances, et 2 ou 3 constats
 * bienveillants produits par des règles (shared/nutritionPlus.ts, sans IA).
 *
 * Point d'extension des activités : `REVIEW_ACTIVITY_SOURCES` (musculation aujourd'hui ; le cardio ajoutera sa
 * source qui renvoie `{ kind: 'cardio_…', sessions, minutes }` sans autre changement).
 */
import type { ReviewSettings, WeeklyActivity, WeeklyReview, WeeklyReviewDay } from '../../../shared/types';
import { addDays, isInTarget, reviewInsights, weekStart } from '../../../shared/nutritionPlus';
import { all, get, run, type Db } from '../db/index';
import { badRequest } from '../errors';
import { dayPlans, type DayClock } from './cycling';
import { localDate } from './dates';

export interface ActivityContext {
  db: Db;
  userId: number;
  tz: string;
  from: string;
  to: string;
}

export interface ReviewActivitySource {
  kind: string;
  summary(ctx: ActivityContext): WeeklyActivity | null;
}

/** Séances de musculation terminées (date locale du début), durée réelle. */
export const strengthActivitySource: ReviewActivitySource = {
  kind: 'strength',
  summary({ db, userId, tz, from, to }) {
    const rows = all<{ started_at: string; ended_at: string | null }>(
      db,
      `SELECT started_at, ended_at FROM workouts
        WHERE user_id = ? AND status = 'done' AND started_at >= ? AND started_at < ?`,
      userId,
      addDays(from, -1),
      addDays(to, 2),
    );
    let sessions = 0;
    let minutes = 0;
    for (const r of rows) {
      const start = new Date(r.started_at);
      if (Number.isNaN(start.getTime())) continue;
      const local = localDate(start, tz);
      if (local < from || local > to) continue;
      sessions++;
      const end = r.ended_at ? Date.parse(r.ended_at) : Number.NaN;
      if (Number.isFinite(end) && end > start.getTime()) minutes += Math.min(600, (end - start.getTime()) / 60_000);
    }
    return sessions > 0 ? { kind: 'strength', sessions, minutes: Math.round(minutes) } : null;
  },
};

/** Séances de cardio (phase 18) : jour local enregistré avec la séance, durée saisie. */
export const cardioActivitySource: ReviewActivitySource = {
  kind: 'cardio',
  summary({ db, userId, from, to }) {
    const row = get<{ sessions: number; seconds: number | null }>(
      db,
      'SELECT COUNT(*) AS sessions, SUM(duration_s) AS seconds FROM cardio_sessions WHERE user_id = ? AND date >= ? AND date <= ?',
      userId,
      from,
      to,
    );
    return row && row.sessions > 0 ? { kind: 'cardio', sessions: row.sessions, minutes: Math.round((row.seconds ?? 0) / 60) } : null;
  },
};

/** Sources d'activités du bilan. */
export const REVIEW_ACTIVITY_SOURCES: ReviewActivitySource[] = [strengthActivitySource, cardioActivitySource];

const r1 = (n: number) => Math.round(n * 10) / 10;
const r0 = (n: number) => Math.round(n);
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function avgWeight(db: Db, userId: number, from: string, to: string): { avg: number; first: number; last: number; n: number } | null {
  const rows = all<{ weight_kg: number }>(
    db,
    'SELECT weight_kg FROM weights WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date',
    userId,
    from,
    to,
  );
  if (rows.length === 0) return null;
  return { avg: avg(rows.map((r) => r.weight_kg))!, first: rows[0]!.weight_kg, last: rows.at(-1)!.weight_kg, n: rows.length };
}

/** Lundi par défaut : celui de la semaine précédente (dernière semaine complète). */
export function defaultReviewStart(today: string): string {
  return addDays(weekStart(today), -7);
}

export function weeklyReview(db: Db, userId: number, start: string, clock: DayClock): WeeklyReview {
  if (weekStart(start) !== start) throw badRequest('La semaine commence un lundi.');
  const currentStart = weekStart(clock.today);
  if (start > currentStart) throw badRequest('Ce bilan n’est pas encore disponible.');
  const end = addDays(start, 6);

  const food = new Map(
    all<{ date: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number }>(
      db,
      `SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g, SUM(carbs_g) AS carbs_g, SUM(fat_g) AS fat_g
         FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date`,
      userId,
      start,
      end,
    ).map((r) => [r.date, r]),
  );
  const water = new Map(
    all<{ date: string; ml: number }>(
      db,
      'SELECT date, SUM(ml) AS ml FROM water_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date',
      userId,
      start,
      end,
    ).map((r) => [r.date, r.ml]),
  );
  const plans = dayPlans(db, userId, start, end, clock);

  const days: WeeklyReviewDay[] = plans.map((p) => {
    const f = food.get(p.date);
    const future = p.date > clock.today;
    const kcal = f?.kcal ?? 0;
    const logged = !!f;
    return {
      date: p.date,
      logged,
      kcal: r0(kcal),
      protein_g: r1(f?.protein_g ?? 0),
      carbs_g: r1(f?.carbs_g ?? 0),
      fat_g: r1(f?.fat_g ?? 0),
      water_ml: r0(water.get(p.date) ?? 0),
      day_type: p.type,
      targets: p.targets,
      in_target: logged && !future ? isInTarget(kcal, p.targets?.kcal) : null,
      future,
    };
  });

  const elapsed = days.filter((d) => !d.future);
  const logged = elapsed.filter((d) => d.logged);
  const withTarget = logged.filter((d) => d.targets);
  const inTargetDays = logged.filter((d) => d.in_target === true).length;
  const averages = logged.length
    ? {
        kcal: r0(avg(logged.map((d) => d.kcal))!),
        protein_g: r1(avg(logged.map((d) => d.protein_g))!),
        carbs_g: r1(avg(logged.map((d) => d.carbs_g))!),
        fat_g: r1(avg(logged.map((d) => d.fat_g))!),
      }
    : null;
  const targetAverages = withTarget.length
    ? {
        kcal: r0(avg(withTarget.map((d) => d.targets!.kcal))!),
        protein_g: r1(avg(withTarget.map((d) => d.targets!.protein_g))!),
        carbs_g: r1(avg(withTarget.map((d) => d.targets!.carbs_g))!),
        fat_g: r1(avg(withTarget.map((d) => d.targets!.fat_g))!),
      }
    : null;

  const waterTargets = elapsed.map((d) => d.targets?.water_ml ?? 0).filter((n) => n > 0);
  const waterTarget = waterTargets.length ? r0(avg(waterTargets)!) : null;
  const waterAvg = elapsed.length ? r0(avg(elapsed.map((d) => d.water_ml))!) : 0;
  const waterReached = elapsed.filter((d) => d.targets?.water_ml && d.water_ml >= d.targets.water_ml).length;

  const w = avgWeight(db, userId, start, end);
  const prev = avgWeight(db, userId, addDays(start, -7), addDays(start, -1));
  const weight = w
    ? {
        avg_kg: r1(w.avg),
        first_kg: w.first,
        last_kg: w.last,
        entries: w.n,
        previous_avg_kg: prev ? r1(prev.avg) : null,
        change_kg: prev ? r1(w.avg - prev.avg) : null,
      }
    : null;

  const activities = REVIEW_ACTIVITY_SOURCES.map((s) => s.summary({ db, userId, tz: clock.tz, from: start, to: end })).filter(
    (a): a is WeeklyActivity => a !== null,
  );

  const insights = reviewInsights({
    daysElapsed: elapsed.length,
    loggedDays: logged.length,
    inTargetDays,
    daysWithTarget: withTarget.length,
    avgKcal: averages?.kcal ?? null,
    avgTargetKcal: targetAverages?.kcal ?? null,
    avgProtein: averages?.protein_g ?? null,
    avgTargetProtein: targetAverages?.protein_g ?? null,
    avgWaterMl: waterAvg,
    targetWaterMl: waterTarget,
    sessions: activities.reduce((a, x) => a + x.sessions, 0),
    weightChangeKg: weight?.change_kg ?? null,
  });

  return {
    week_start: start,
    week_end: end,
    today: clock.today,
    current: start === currentStart,
    days_elapsed: elapsed.length,
    days,
    logged_days: logged.length,
    in_target_days: inTargetDays,
    averages,
    target_averages: targetAverages,
    water: { avg_ml: waterAvg, days_reached: waterReached, target_ml: waterTarget },
    weight,
    activities,
    insights,
    has_next: start < currentStart,
  };
}

// ───────────── Réglage de la notification du lundi ─────────────

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = { push_enabled: false, push_time: '08:30' };

export function getReviewSettings(db: Db, userId: number): ReviewSettings {
  const r = get<{ push_enabled: number; push_time: string }>(
    db,
    'SELECT push_enabled, push_time FROM review_settings WHERE user_id = ?',
    userId,
  );
  return r ? { push_enabled: r.push_enabled === 1, push_time: r.push_time } : { ...DEFAULT_REVIEW_SETTINGS };
}

export function saveReviewSettings(db: Db, userId: number, s: ReviewSettings, nowIso: string, lastSentOn: string | null): void {
  run(
    db,
    `INSERT INTO review_settings (user_id, push_enabled, push_time, last_sent_on, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET push_enabled = excluded.push_enabled, push_time = excluded.push_time,
       last_sent_on = excluded.last_sent_on, updated_at = excluded.updated_at`,
    userId,
    s.push_enabled ? 1 : 0,
    s.push_time,
    lastSentOn,
    nowIso,
  );
}
