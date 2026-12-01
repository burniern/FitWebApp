import type { Meal } from '@shared/types';

/** Repas proposé selon l'heure locale : < 10 h 30 petit-déjeuner, < 14 h 30 déjeuner, < 17 h 30 collation, sinon dîner. */
export function mealForTime(now: Date = new Date()): Meal {
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (minutes < 10 * 60 + 30) return 'breakfast';
  if (minutes < 14 * 60 + 30) return 'lunch';
  if (minutes < 17 * 60 + 30) return 'snack';
  return 'dinner';
}

/** kcal restantes (négatif = dépassement). */
export function kcalRemaining(consumed: number, target: number): number {
  return Math.round(target) - Math.round(consumed);
}
