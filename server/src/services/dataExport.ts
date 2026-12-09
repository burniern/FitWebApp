/**
 * Export CSV par domaine (phase 21, docs/DONNEES.md) : journal, poids, mensurations, séances (une ligne par série),
 * cardio, bien-être, tension. En-têtes stables en anglais (identiques aux colonnes de l'import), unités métriques
 * dans le nom de colonne, dates ISO. Cellules texte protégées contre l'injection de formules (services/csv.ts).
 * Toutes les requêtes sont filtrées par `user_id`.
 */
import type { AppLocale, ExportDomain } from '../../../shared/types';
import { all, type Db } from '../db/index';
import { addDaysIso } from './dates';
import { toCsv, type CsvCell, type CsvWriteOptions } from './csv';

interface Range {
  from: string;
  to: string;
}

type Table = { header: string[]; rows: CsvCell[][] };

const NAME_COLUMN: Record<AppLocale, string> = { fr: 'name_fr', de: 'name_de', it: 'name_it', en: 'name_en' };

function tableOf(db: Db, userId: number, domain: ExportDomain, r: Range, lang: AppLocale, tz: string): Table {
  switch (domain) {
    case 'weights': {
      const rows = all<{ date: string; weight_kg: number; note: string | null }>(
        db,
        'SELECT date, weight_kg, note FROM weights WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date',
        userId,
        r.from,
        r.to,
      );
      return { header: ['date', 'weight_kg', 'note'], rows: rows.map((x) => [x.date, x.weight_kg, x.note]) };
    }
    case 'measurements': {
      const keys = ['waist_cm', 'hips_cm', 'chest_cm', 'arm_cm', 'thigh_cm', 'neck_cm', 'body_fat_pct'];
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT date, ${keys.join(', ')} FROM measurements WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date`,
        userId,
        r.from,
        r.to,
      );
      return { header: ['date', ...keys], rows: rows.map((x) => ['date', ...keys].map((k) => x[k] ?? null)) };
    }
    case 'diary': {
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT date, meal, name, quantity_g, kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, origin
           FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date, meal, id`,
        userId,
        r.from,
        r.to,
      );
      const header = ['date', 'meal', 'name', 'quantity_g', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugars_g', 'sat_fat_g', 'salt_g', 'origin'];
      const water = all<{ date: string; ml: number }>(
        db,
        'SELECT date, SUM(ml) AS ml FROM water_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date',
        userId,
        r.from,
        r.to,
      );
      return {
        header: [...header, 'water_ml'],
        rows: [
          ...rows.map((x) => [...header.map((k) => (k === 'quantity_g' && x.origin === 'quick' ? null : (x[k] ?? null))), null]),
          // Eau : une ligne par jour (repas « water »), pour garder un seul fichier par domaine.
          ...water.map((w) => [w.date, 'water', null, null, null, null, null, null, null, null, null, null, null, Math.round(w.ml)]),
        ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      };
    }
    case 'workouts': {
      const nameCol = NAME_COLUMN[lang];
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT w.started_at, w.ended_at, w.name AS workout, COALESCE(e.${nameCol}, e.name_fr, e.name_en) AS exercise,
                s.set_index, s.is_warmup, s.group_key, s.reps, s.weight_kg, s.duration_s, s.done
           FROM workout_sets s
           JOIN workouts w ON w.id = s.workout_id AND w.user_id = s.user_id
           LEFT JOIN exercises e ON e.id = s.exercise_id AND (e.user_id IS NULL OR e.user_id = s.user_id)
          WHERE s.user_id = ? AND w.status = 'done' AND w.started_at >= ? AND w.started_at < ?
          ORDER BY w.started_at, s.exercise_order, s.set_index`,
        userId,
        // Marge d'un jour de chaque côté (fuseau), filtrée ensuite sur la date locale.
        addDaysIso(r.from, -1),
        addDaysIso(r.to, 2),
      );
      const day = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
      const inRange = rows.filter((x) => {
        const d = day(String(x.started_at));
        return d >= r.from && d <= r.to;
      });
      return {
        // Phase 20 : `set_type` distingue clairement les séries d'échauffement (`warmup`, exclues des récapitulatifs et du
        // rapport) des séries de travail (`work`) ; `group` : lettre du superset ou du circuit (vide sinon).
        header: ['date', 'started_at', 'ended_at', 'workout', 'exercise', 'set', 'set_type', 'group', 'reps', 'weight_kg', 'duration_s', 'done'],
        rows: inRange.map((x) => [
          day(String(x.started_at)),
          x.started_at,
          x.ended_at,
          x.workout,
          x.exercise,
          Number(x.set_index) + 1,
          Number(x.is_warmup) === 1 ? 'warmup' : 'work',
          x.group_key,
          x.reps,
          x.weight_kg,
          x.duration_s,
          x.done,
        ]),
      };
    }
    case 'cardio': {
      const header = ['date', 'started_at', 'activity', 'duration_s', 'distance_m', 'elevation_m', 'avg_hr', 'rpe', 'energy_kcal', 'notes'];
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT ${header.join(', ')} FROM cardio_sessions WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY started_at`,
        userId,
        r.from,
        r.to,
      );
      return { header, rows: rows.map((x) => header.map((k) => x[k] ?? null)) };
    }
    case 'wellbeing': {
      const header = ['date', 'sleep_min', 'sleep_quality', 'steps', 'energy', 'mood', 'resting_hr'];
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT ${header.join(', ')} FROM wellbeing_days WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date`,
        userId,
        r.from,
        r.to,
      );
      return { header, rows: rows.map((x) => header.map((k) => x[k] ?? null)) };
    }
    case 'blood_pressure': {
      const header = ['measured_at', 'date', 'systolic', 'diastolic', 'pulse', 'note'];
      const rows = all<Record<string, number | string | null>>(
        db,
        `SELECT ${header.join(', ')} FROM blood_pressure WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY measured_at`,
        userId,
        r.from,
        r.to,
      );
      return { header, rows: rows.map((x) => header.map((k) => x[k] ?? null)) };
    }
  }
}

export function exportCsv(
  db: Db,
  userId: number,
  domain: ExportDomain,
  range: Range,
  o: CsvWriteOptions & { lang: AppLocale; tz: string },
): { csv: string; rows: number } {
  const t = tableOf(db, userId, domain, range, o.lang, o.tz);
  return { csv: toCsv(t.header, t.rows, o), rows: t.rows.length };
}
