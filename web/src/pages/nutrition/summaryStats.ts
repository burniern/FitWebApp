import type { DiarySummaryDay, ISODate } from '@shared/types';
import { addDaysISO } from '../../lib/format';

export interface NutritionStats {
  /** Jours avec au moins un aliment saisi. */
  loggedDays: number;
  avg: { kcal: number; protein_g: number; carbs_g: number; fat_g: number; water_ml: number } | null;
  /** Jours saisis dont les kcal sont à ±10 % de l'objectif du jour (null sans objectif). */
  onTargetDays: number | null;
}

/** Série complète du `from` au `to` (jours sans saisie à 0), pour le graphique. */
export function fillDays(summary: ReadonlyArray<DiarySummaryDay>, from: ISODate, to: ISODate): DiarySummaryDay[] {
  const byDate = new Map(summary.map((d) => [d.date, d]));
  const out: DiarySummaryDay[] = [];
  for (let d = from; d <= to; d = addDaysISO(d, 1)) {
    out.push(byDate.get(d) ?? { date: d, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, water_ml: 0 });
  }
  return out;
}

/** Vrai si `kcal` est à ±10 % de l'objectif. */
export function isOnTarget(kcal: number, target: number): boolean {
  return target > 0 && Math.abs(kcal - target) <= target * 0.1;
}

/**
 * Moyennes sur les jours saisis (kcal > 0) — un jour sans saisie n'est pas un jour à 0 kcal.
 * L'eau est moyennée sur les jours où de l'eau a été notée.
 */
export function nutritionStats(
  summary: ReadonlyArray<DiarySummaryDay>,
  targetKcal: number | null | ((date: ISODate) => number | null),
): NutritionStats {
  // Objectif unique, ou objectif de chaque jour (jours d'entraînement / de repos, phase 18).
  const targetOf = typeof targetKcal === 'function' ? targetKcal : () => targetKcal;
  const logged = summary.filter((d) => d.kcal > 0);
  const watered = summary.filter((d) => d.water_ml > 0);
  const mean = (xs: ReadonlyArray<DiarySummaryDay>, k: keyof Omit<DiarySummaryDay, 'date'>) =>
    xs.length ? xs.reduce((acc, d) => acc + d[k], 0) / xs.length : 0;
  const avg =
    logged.length || watered.length
      ? {
          kcal: mean(logged, 'kcal'),
          protein_g: mean(logged, 'protein_g'),
          carbs_g: mean(logged, 'carbs_g'),
          fat_g: mean(logged, 'fat_g'),
          water_ml: mean(watered, 'water_ml'),
        }
      : null;
  return {
    loggedDays: logged.length,
    avg,
    onTargetDays: logged.some((d) => (targetOf(d.date) ?? 0) > 0) || (typeof targetKcal === 'number' && targetKcal > 0)
      ? logged.filter((d) => isOnTarget(d.kcal, targetOf(d.date) ?? 0)).length
      : null,
  };
}

/** Graduations régulières de l'axe des calories (5 valeurs, pas « rond »), objectif et max compris avec 10 % de marge. */
export function kcalTicks(maxY: number): number[] {
  const raw = (Math.max(maxY, 100) * 1.1) / 4;
  const steps = [25, 50, 100, 200, 250, 500, 750, 1000, 1500, 2000, 2500, 5000];
  const step = steps.find((s) => s >= raw) ?? Math.ceil(raw / 1000) * 1000;
  return [0, step, step * 2, step * 3, step * 4];
}
