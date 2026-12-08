/**
 * Objectifs différents les jours d'entraînement et les jours de repos (« cyclage », phase 18).
 * TypeScript pur, aucune dépendance. Unités : kcal et g.
 *
 * Principe : on mange un peu plus les jours où l'on s'entraîne et un peu moins les autres jours, sans changer le
 * total de la semaine. Avec N jours d'entraînement par semaine, un objectif de base B et un écart D
 * (entraînement − repos) :
 *   repos = B − N·D/7, entraînement = repos + D  →  (N·entraînement + (7 − N)·repos) / 7 = B.
 * Les deux objectifs sont arrondis au kcal : la moyenne hebdomadaire reste égale à B à 0,5 kcal près.
 *
 * Bornes de sécurité (l'écart est réduit, `limited` = vrai) :
 * - énergie d'un jour de repos jamais sous `restFloorKcal(B)` = max(1200 kcal, 75 % de B), sans dépasser B
 *   (1200 kcal : seuil couramment retenu en dessous duquel un apport non suivi médicalement est déconseillé ;
 *   75 % : un jour de repos ne doit pas devenir un jour de jeûne). Si B ≤ 1200 kcal, pas de cyclage ;
 * - glucides d'un jour de repos jamais sous min(50 g, glucides de base) — jamais négatifs ;
 *   lipides jamais sous la moitié des lipides de base ;
 * - protéines, fibres et eau inchangées.
 */
import type { CyclingPlan, CyclingSettings, DayType, NutritionTargets } from './types';

/** Préréglage simple : environ +10 % les jours d'entraînement et −10 % les jours de repos (écart = 20 % de B). */
export const CYCLING_PRESET_PERCENT = 10;
export const CYCLING_MIN_KCAL = 1200;
export const CYCLING_MIN_SHARE = 0.75;
export const CYCLING_MIN_CARBS_G = 50;
export const CYCLING_MIN_FAT_SHARE = 0.5;
export const CYCLING_MAX_GAP_KCAL = 1500;
export const MIN_TRAINING_DAYS = 1;
export const MAX_TRAINING_DAYS = 6;

export const DEFAULT_CYCLING: Readonly<CyclingSettings> = {
  enabled: false,
  gap_mode: 'preset',
  gap_kcal: 400,
  split: 'carbs',
  training_days_source: 'program',
  training_days_per_week: 3,
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Nombre de jours d'entraînement retenu : programme suivi (si choisi et actif), sinon la saisie ; borné à 1–6. */
export function trainingDaysPerWeek(settings: Pick<CyclingSettings, 'training_days_source' | 'training_days_per_week'>, programDays: number | null): number {
  const n = settings.training_days_source === 'program' && programDays ? programDays : settings.training_days_per_week;
  return clamp(Math.round(Number.isFinite(n) ? n : DEFAULT_CYCLING.training_days_per_week), MIN_TRAINING_DAYS, MAX_TRAINING_DAYS);
}

/** Écart demandé (kcal) entre un jour d'entraînement et un jour de repos, avant les bornes de sécurité. */
export function requestedGapKcal(settings: Pick<CyclingSettings, 'gap_mode' | 'gap_kcal'>, baseKcal: number): number {
  const gap = settings.gap_mode === 'preset' ? (2 * CYCLING_PRESET_PERCENT * baseKcal) / 100 : settings.gap_kcal;
  return clamp(Number.isFinite(gap) ? gap : 0, 0, CYCLING_MAX_GAP_KCAL);
}

/** Plancher d'énergie d'un jour de repos : max(1200 kcal, 75 % de B), jamais au-dessus de B. */
export function restFloorKcal(baseKcal: number): number {
  return Math.min(baseKcal, Math.max(CYCLING_MIN_KCAL, Math.ceil(baseKcal * CYCLING_MIN_SHARE)));
}

const carbsFloor = (carbs: number) => Math.min(Math.max(carbs, 0), CYCLING_MIN_CARBS_G);

/** Glucides et lipides après une variation d'énergie `deltaKcal` (positive ou négative), selon la répartition. */
function applyDelta(base: NutritionTargets, deltaKcal: number, split: CyclingSettings['split']): { carbs: number; fat: number } {
  const c = Math.max(base.carbs_g, 0);
  const f = Math.max(base.fat_g, 0);
  const nonProtein = 4 * c + 9 * f;
  const carbsShare = split === 'carbs' || nonProtein <= 0 ? 1 : (4 * c) / nonProtein;
  if (deltaKcal >= 0) {
    return { carbs: c + (deltaKcal * carbsShare) / 4, fat: f + (deltaKcal * (1 - carbsShare)) / 9 };
  }
  const reduce = -deltaKcal;
  const maxFromCarbs = (c - carbsFloor(c)) * 4;
  const maxFromFat = f * (1 - CYCLING_MIN_FAT_SHARE) * 9;
  let fromCarbs = Math.min(reduce * carbsShare, maxFromCarbs);
  let fromFat = Math.min(reduce - fromCarbs, maxFromFat);
  // Ce que les lipides ne peuvent pas absorber revient aux glucides (jusqu'à leur plancher).
  fromCarbs = Math.min(maxFromCarbs, reduce - fromFat);
  fromFat = Math.min(maxFromFat, reduce - fromCarbs);
  return { carbs: c - fromCarbs / 4, fat: f - fromFat / 9 };
}

function dayTargets(base: NutritionTargets, kcal: number, split: CyclingSettings['split']): NutritionTargets {
  const { carbs, fat } = applyDelta(base, kcal - base.kcal, split);
  return {
    kcal,
    protein_g: base.protein_g,
    carbs_g: Math.max(0, Math.round(carbs)),
    fat_g: Math.max(0, Math.round(fat)),
    fiber_g: base.fiber_g,
    water_ml: base.water_ml,
  };
}

/**
 * Objectifs d'un jour d'entraînement et d'un jour de repos pour l'objectif de base `base` (automatique ou manuel)
 * et `trainingDays` jours d'entraînement par semaine. Fonctionne aussi réglage désactivé (aperçu).
 */
export function cyclingPlan(
  base: NutritionTargets,
  settings: Pick<CyclingSettings, 'gap_mode' | 'gap_kcal' | 'split'>,
  trainingDays: number,
): CyclingPlan {
  const n = clamp(Math.round(trainingDays), MIN_TRAINING_DAYS, MAX_TRAINING_DAYS);
  const b = base.kcal;
  const requested = requestedGapKcal(settings, b);
  // Plancher d'énergie : repos = B − n·D/7 ≥ plancher.
  const maxByEnergy = ((b - restFloorKcal(b)) * 7) / n;
  // Plancher des glucides et des lipides : la baisse d'un jour de repos (n·D/7) doit pouvoir être absorbée.
  const c = Math.max(base.carbs_g, 0);
  const maxReduce = (c - carbsFloor(c)) * 4 + Math.max(base.fat_g, 0) * (1 - CYCLING_MIN_FAT_SHARE) * 9;
  const maxByMacros = (maxReduce * 7) / n;
  const gap = Math.max(0, Math.min(requested, maxByEnergy, maxByMacros));
  const restKcal = Math.round(b - (n * gap) / 7);
  const trainingKcal = Math.round(b + ((7 - n) * gap) / 7);
  const average = (n * trainingKcal + (7 - n) * restKcal) / 7;
  return {
    base: { ...base },
    training: dayTargets(base, trainingKcal, settings.split),
    rest: dayTargets(base, restKcal, settings.split),
    training_days_per_week: n,
    gap_kcal: trainingKcal - restKcal,
    weekly_average_kcal: Math.round(average * 10) / 10,
    limited: requested - gap > 0.5,
  };
}

/** Objectifs appliqués un jour donné : ceux du type du jour si le cyclage est activé, sinon la base. */
export function targetsForDay(plan: CyclingPlan | null, base: NutritionTargets, type: DayType, enabled: boolean): NutritionTargets {
  if (!enabled || !plan) return base;
  return type === 'training' ? plan.training : plan.rest;
}
