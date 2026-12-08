/**
 * Détection des jours d'entraînement (phase 18) : un jour est un jour d'entraînement si au moins une **source**
 * le signale. Les sources sont agrégées par `detectTrainingDays` ; chacune renvoie les dates (locales, fuseau de
 * l'utilisateur) qu'elle signale dans un intervalle, ce qui sert aussi bien au jour courant qu'à un historique.
 *
 * Sources actuelles, par ordre de priorité (la première qui signale un jour donne sa `source`) :
 * 1. `workout` — séance de musculation faite ou en cours ce jour-là (date locale du début de séance) ;
 * 2. `planned` — séance prévue ce jour-là : les programmes n'ont pas de jours de la semaine (rotation A/B/C…),
 *    la seule notion de jours prévus est le **rappel « Séance » activé** pour ce jour de la semaine. Comptée
 *    seulement pour aujourd'hui et les jours à venir : un jour passé prévu mais sans séance redevient un jour de repos.
 *
 * Point d'extension : le cardio (autre branche de la phase 18) ajoute une source `{ key: 'workout', dates }`
 * (séance de cardio faite) — ou une séance prévue (`planned`) — dans `TRAINING_DAY_SOURCES`, sans autre changement.
 */
import type { DayTypeSource } from '../../../shared/types';
import { all, type Db } from '../db/index';
import { addDaysIso, isoWeekday, localDate } from './dates';
import { parseReminderDays } from './reminders';

export interface DetectionContext {
  db: Db;
  userId: number;
  /** Fuseau de l'utilisateur (préférences). */
  tz: string;
  /** Date locale du jour (fuseau de l'utilisateur). */
  today: string;
}

/** Source d'un jour d'entraînement : renvoie les dates signalées dans [from, to] (dates locales 'YYYY-MM-DD'). */
export interface TrainingDaySource {
  key: Exclude<DayTypeSource, 'manual' | 'none'>;
  dates(ctx: DetectionContext, from: string, to: string): Set<string>;
}

/** Séances de musculation faites ou en cours (date locale du début). Marge d'un jour de part et d'autre pour le fuseau. */
export const strengthWorkoutSource: TrainingDaySource = {
  key: 'workout',
  dates({ db, userId, tz }, from, to) {
    const rows = all<{ started_at: string }>(
      db,
      `SELECT started_at FROM workouts
        WHERE user_id = ? AND status IN ('done', 'active') AND started_at >= ? AND started_at < ?`,
      userId,
      addDaysIso(from, -1),
      addDaysIso(to, 2),
    );
    const out = new Set<string>();
    for (const r of rows) {
      const d = new Date(r.started_at);
      if (Number.isNaN(d.getTime())) continue;
      const local = localDate(d, tz);
      if (local >= from && local <= to) out.add(local);
    }
    return out;
  },
};

/** Séance prévue : rappel « Séance » activé ce jour de la semaine (aujourd'hui et jours à venir seulement). */
export const plannedWorkoutSource: TrainingDaySource = {
  key: 'planned',
  dates({ db, userId, today }, from, to) {
    const out = new Set<string>();
    const start = from > today ? from : today;
    if (start > to) return out;
    const weekdays = new Set<number>();
    for (const r of all<{ days: string }>(db, "SELECT days FROM reminders WHERE user_id = ? AND kind = 'workout' AND enabled = 1", userId)) {
      for (const d of parseReminderDays(r.days)) weekdays.add(d);
    }
    if (weekdays.size === 0) return out;
    for (let d = start; d <= to; d = addDaysIso(d, 1)) if (weekdays.has(isoWeekday(d))) out.add(d);
    return out;
  },
};

/** Sources agrégées, par ordre de priorité. Le cardio s'ajoute ici. */
export const TRAINING_DAY_SOURCES: ReadonlyArray<TrainingDaySource> = [strengthWorkoutSource, plannedWorkoutSource];

/** Jours d'entraînement détectés dans [from, to] → source (la première source qui signale le jour). */
export function detectTrainingDays(
  ctx: DetectionContext,
  from: string,
  to: string,
  sources: ReadonlyArray<TrainingDaySource> = TRAINING_DAY_SOURCES,
): Map<string, TrainingDaySource['key']> {
  const out = new Map<string, TrainingDaySource['key']>();
  for (const s of sources) {
    for (const d of s.dates(ctx, from, to)) if (!out.has(d)) out.set(d, s.key);
  }
  return out;
}

/** Source qui fait de `date` un jour d'entraînement, ou null (jour de repos). */
export function detectTrainingDay(ctx: DetectionContext, date: string): TrainingDaySource['key'] | null {
  return detectTrainingDays(ctx, date, date).get(date) ?? null;
}

/** Vrai si une séance (musculation, puis cardio) est faite, en cours ou prévue ce jour-là. */
export function isTrainingDay(ctx: DetectionContext, date: string): boolean {
  return detectTrainingDay(ctx, date) !== null;
}
