/** Repas proposé selon l'heure (partagé avec la page d'ajout). */
export { mealForTime } from '../../lib/nutrition';

/** kcal restantes (négatif = dépassement). */
export function kcalRemaining(consumed: number, target: number): number {
  return Math.round(target) - Math.round(consumed);
}
