/**
 * Régularité et badges (phase 22, docs/SOCIAL.md §Régularité) : calcul pur, sans dépendance.
 *
 * Principes (choix du propriétaire) : sobre, **sans culpabilisation**. Aucune « série perdue » : la régularité est
 * comptée en **semaines actives** (au moins une séance ou un cardio dans la semaine, lundi → dimanche) ; la semaine
 * en cours ne casse jamais la série tant qu'elle n'est pas terminée ; le total des semaines actives ne diminue jamais.
 * Les badges ne se perdent pas : ce sont des cumuls.
 */
import type { Badge, BadgeKey } from './types';

export interface MotivationInput {
  /** Jour local de l'utilisateur. */
  today: string;
  /** Dates locales des séances de musculation terminées (une par séance). */
  workoutDates: readonly string[];
  /** Séances de cardio (date locale, durée en secondes). */
  cardio: ReadonlyArray<{ date: string; duration_s: number }>;
  /** Dates locales distinctes ayant au moins une entrée de journal alimentaire. */
  loggedDates: readonly string[];
}

export interface MotivationResult {
  active_days_7: number;
  active_days_28: number;
  active_weeks_streak: number;
  active_weeks_total: number;
  logged_days_total: number;
  badges: Badge[];
}

const DAY_MS = 86_400_000;
const dayNumber = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);
/** Numéro de semaine (lundi) : jours depuis le 1970-01-05 (un lundi) divisés par 7. */
const weekNumber = (iso: string): number => Math.floor((dayNumber(iso) - 4) / 7);

/** Seuils des badges (cumuls, jamais perdus). */
export const BADGE_THRESHOLDS: ReadonlyArray<{ key: BadgeKey; metric: 'workouts' | 'cardio' | 'cardio_hours' | 'logged' | 'weeks'; target: number }> = [
  { key: 'first_workout', metric: 'workouts', target: 1 },
  { key: 'workouts_10', metric: 'workouts', target: 10 },
  { key: 'workouts_50', metric: 'workouts', target: 50 },
  { key: 'workouts_100', metric: 'workouts', target: 100 },
  { key: 'first_cardio', metric: 'cardio', target: 1 },
  { key: 'cardio_hours_10', metric: 'cardio_hours', target: 10 },
  { key: 'logged_days_7', metric: 'logged', target: 7 },
  { key: 'logged_days_30', metric: 'logged', target: 30 },
  { key: 'logged_days_100', metric: 'logged', target: 100 },
  { key: 'active_weeks_4', metric: 'weeks', target: 4 },
  { key: 'active_weeks_12', metric: 'weeks', target: 12 },
];

export function computeMotivation(input: MotivationInput): MotivationResult {
  const today = dayNumber(input.today);
  // Les dates futures (horloge d'un appareil décalée) ne comptent pas.
  const past = (d: string) => dayNumber(d) <= today;
  const workoutDates = input.workoutDates.filter(past);
  const cardio = input.cardio.filter((c) => past(c.date));
  const logged = new Set(input.loggedDates.filter(past));
  const active = new Set([...workoutDates, ...cardio.map((c) => c.date)]);
  const activeWithin = (days: number) => [...active].filter((d) => today - dayNumber(d) < days).length;

  const weeks = new Set([...active].map(weekNumber));
  const currentWeek = weekNumber(input.today);
  // Semaine en cours sans activité : la série court jusqu'à la semaine précédente (jamais « perdue » avant la fin).
  let w = weeks.has(currentWeek) ? currentWeek : currentWeek - 1;
  let streak = 0;
  while (weeks.has(w)) {
    streak += 1;
    w -= 1;
  }

  const cardioHours = Math.floor(cardio.reduce((s, c) => s + c.duration_s, 0) / 3600);
  const values = {
    workouts: workoutDates.length,
    cardio: cardio.length,
    cardio_hours: cardioHours,
    logged: logged.size,
    weeks: weeks.size,
  };
  const badges: Badge[] = BADGE_THRESHOLDS.map(({ key, metric, target }) => {
    const value = values[metric];
    return { key, earned: value >= target, value: Math.min(value, target), target };
  });
  return {
    active_days_7: activeWithin(7),
    active_days_28: activeWithin(28),
    active_weeks_streak: streak,
    active_weeks_total: weeks.size,
    logged_days_total: logged.size,
    badges,
  };
}
