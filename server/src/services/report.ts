/**
 * Rapport pour le médecin ou le coach (phase 21) : agrégats de la période et des sections choisies, mis en page et
 * imprimé par le navigateur (page dédiée, CSS d'impression, « Enregistrer en PDF »). Aucune donnée ne sort de
 * l'instance ; aucune interprétation médicale. Tout est filtré par `user_id`.
 */
import { round, statOf } from '../../../shared/health';
import type { BloodPressureEntry, CardioActivity, HealthReport, Measurement, ReportSection, Sex } from '../../../shared/types';
import { all, get, type Db } from '../db/index';
import { baseTargets } from './profile';
import { listBloodPressure, listWellbeingDays } from './wellbeing';

const MAX_READINGS = 200;

export function buildReport(
  db: Db,
  userId: number,
  opts: { from: string; to: string; sections: ReportSection[]; today: string; tz: string; now: Date },
): HealthReport {
  const { from, to, sections } = opts;
  const user = get<{ display_name: string; birth_year: number | null }>(db, 'SELECT display_name, birth_year FROM users WHERE id = ?', userId)!;
  const profile = get<{ sex: Sex; height_cm: number }>(db, 'SELECT sex, height_cm FROM profile WHERE user_id = ?', userId);
  const report: HealthReport = {
    from,
    to,
    generated_at: opts.now.toISOString(),
    sections,
    user: { display_name: user.display_name, birth_year: user.birth_year, sex: profile?.sex ?? null, height_cm: profile?.height_cm ?? null },
  };
  const has = (s: ReportSection) => sections.includes(s);

  if (has('weight')) {
    const entries = all<{ date: string; weight_kg: number }>(
      db,
      'SELECT date, weight_kg FROM weights WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date',
      userId,
      from,
      to,
    );
    const first = entries[0]?.weight_kg ?? null;
    const last = entries.at(-1)?.weight_kg ?? null;
    report.weight = {
      entries,
      first,
      last,
      change_kg: first !== null && last !== null ? round(last - first, 1) : null,
      stat: statOf(entries.map((e) => e.weight_kg)),
    };
  }

  if (has('measurements')) {
    const cols = 'id, date, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct';
    const rows = all<Measurement>(db, `SELECT ${cols} FROM measurements WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date`, userId, from, to);
    report.measurements = { first: rows[0] ?? null, last: rows.length > 1 ? rows.at(-1)! : null, count: rows.length };
  }

  if (has('nutrition')) {
    const days = all<{ date: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number }>(
      db,
      `SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g, SUM(carbs_g) AS carbs_g, SUM(fat_g) AS fat_g
         FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date`,
      userId,
      from,
      to,
    );
    const water = all<{ ml: number }>(
      db,
      'SELECT SUM(ml) AS ml FROM water_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date',
      userId,
      from,
      to,
    );
    report.nutrition = {
      days_logged: days.length,
      kcal: statOf(days.map((d) => d.kcal), 0),
      protein_g: statOf(days.map((d) => d.protein_g), 0),
      carbs_g: statOf(days.map((d) => d.carbs_g), 0),
      fat_g: statOf(days.map((d) => d.fat_g), 0),
      water_ml: statOf(water.map((w) => w.ml), 0),
      target_kcal: baseTargets(db, userId, opts.today)?.kcal ?? null,
    };
  }

  if (has('training')) {
    const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: opts.tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
    const workouts = all<{ id: string; name: string; started_at: string; ended_at: string | null; sets: number }>(
      db,
      `SELECT w.id, w.name, w.started_at, w.ended_at,
              (SELECT COUNT(*) FROM workout_sets s WHERE s.workout_id = w.id AND s.user_id = w.user_id AND s.done = 1 AND s.is_warmup = 0) AS sets
         FROM workouts w WHERE w.user_id = ? AND w.status = 'done' AND w.started_at >= ? AND w.started_at < ?
        ORDER BY w.started_at`,
      userId,
      new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString(),
      new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86_400_000).toISOString(),
    ).filter((w) => {
      const d = day(w.started_at);
      return d >= from && d <= to;
    });
    const minutes = (w: { started_at: string; ended_at: string | null }) =>
      w.ended_at ? Math.max(0, Math.min(600, Math.round((Date.parse(w.ended_at) - Date.parse(w.started_at)) / 60_000))) : 0;
    const weeks = Math.max(1, ((Date.parse(to) - Date.parse(from)) / 86_400_000 + 1) / 7);
    report.training = {
      sessions: workouts.length,
      total_minutes: workouts.reduce((s, w) => s + minutes(w), 0),
      per_week: round(workouts.length / weeks, 1),
      sets: workouts.reduce((s, w) => s + w.sets, 0),
      recent: workouts
        .slice(-15)
        .reverse()
        .map((w) => ({ date: day(w.started_at), name: w.name, minutes: minutes(w), sets: w.sets })),
    };
  }

  if (has('cardio')) {
    const rows = all<{ activity: CardioActivity; sessions: number; duration_s: number; distance_m: number | null; energy_kcal: number | null }>(
      db,
      `SELECT activity, COUNT(*) AS sessions, SUM(duration_s) AS duration_s, SUM(distance_m) AS distance_m, SUM(energy_kcal) AS energy_kcal
         FROM cardio_sessions WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY activity ORDER BY SUM(duration_s) DESC`,
      userId,
      from,
      to,
    );
    report.cardio = {
      sessions: rows.reduce((s, r) => s + r.sessions, 0),
      duration_s: rows.reduce((s, r) => s + r.duration_s, 0),
      distance_m: Math.round(rows.reduce((s, r) => s + (r.distance_m ?? 0), 0)),
      energy_kcal: Math.round(rows.reduce((s, r) => s + (r.energy_kcal ?? 0), 0)),
      by_activity: rows.map((r) => ({ activity: r.activity, sessions: r.sessions, duration_s: r.duration_s, distance_m: Math.round(r.distance_m ?? 0) })),
    };
  }

  const wellbeingDays = has('wellbeing') || has('vitals') ? listWellbeingDays(db, userId, from, to) : [];
  if (has('wellbeing')) {
    report.wellbeing = {
      days: wellbeingDays.filter((d) => d.sleep_min !== null || d.sleep_quality !== null || d.steps !== null || d.energy !== null || d.mood !== null).length,
      sleep_min: statOf(wellbeingDays.map((d) => d.sleep_min), 0),
      sleep_quality: statOf(wellbeingDays.map((d) => d.sleep_quality)),
      steps: statOf(wellbeingDays.map((d) => d.steps), 0),
      energy: statOf(wellbeingDays.map((d) => d.energy)),
      mood: statOf(wellbeingDays.map((d) => d.mood)),
    };
  }

  if (has('vitals')) {
    const readings: BloodPressureEntry[] = listBloodPressure(db, userId, from, to);
    report.vitals = {
      systolic: statOf(readings.map((r) => r.systolic), 0),
      diastolic: statOf(readings.map((r) => r.diastolic), 0),
      pulse: statOf(readings.map((r) => r.pulse), 0),
      resting_hr: statOf(wellbeingDays.map((d) => d.resting_hr), 0),
      readings: readings.slice(-MAX_READINGS),
    };
  }
  return report;
}
