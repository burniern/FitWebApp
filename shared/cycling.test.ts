import { describe, expect, it } from 'vitest';
import {
  CYCLING_MAX_GAP_KCAL,
  DEFAULT_CYCLING,
  cyclingPlan,
  requestedGapKcal,
  restFloorKcal,
  targetsForDay,
  trainingDaysPerWeek,
} from './cycling';
import type { CyclingSettings, NutritionTargets } from './types';

const BASE: NutritionTargets = { kcal: 2200, protein_g: 140, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2750 };
const PRESET: CyclingSettings = { ...DEFAULT_CYCLING, enabled: true };
const CUSTOM = (gap: number, split: CyclingSettings['split'] = 'carbs'): CyclingSettings => ({
  ...PRESET,
  gap_mode: 'custom',
  gap_kcal: gap,
  split,
});
const weekly = (training: number, rest: number, n: number) => (n * training + (7 - n) * rest) / 7;

describe('trainingDaysPerWeek', () => {
  it('programme suivi prioritaire, repli sur la saisie sans programme', () => {
    expect(trainingDaysPerWeek({ training_days_source: 'program', training_days_per_week: 3 }, 4)).toBe(4);
    expect(trainingDaysPerWeek({ training_days_source: 'program', training_days_per_week: 3 }, null)).toBe(3);
    expect(trainingDaysPerWeek({ training_days_source: 'manual', training_days_per_week: 2 }, 5)).toBe(2);
  });
  it('borné à 1–6 (il faut au moins un jour de chaque type)', () => {
    expect(trainingDaysPerWeek({ training_days_source: 'manual', training_days_per_week: 0 }, null)).toBe(1);
    expect(trainingDaysPerWeek({ training_days_source: 'manual', training_days_per_week: 7 }, null)).toBe(6);
    expect(trainingDaysPerWeek({ training_days_source: 'manual', training_days_per_week: Number.NaN }, null)).toBe(3);
  });
});

describe('requestedGapKcal / restFloorKcal', () => {
  it('préréglage : écart de 20 % de l’objectif (≈ +10 % / −10 %)', () => {
    expect(requestedGapKcal(PRESET, 2200)).toBe(440);
  });
  it('personnalisé : écart saisi, borné à 0–1500 kcal', () => {
    expect(requestedGapKcal(CUSTOM(300), 2200)).toBe(300);
    expect(requestedGapKcal(CUSTOM(-50), 2200)).toBe(0);
    expect(requestedGapKcal(CUSTOM(9000), 2200)).toBe(CYCLING_MAX_GAP_KCAL);
  });
  it('plancher : max(1200 kcal, 75 %) sans dépasser l’objectif', () => {
    expect(restFloorKcal(2200)).toBe(1650);
    expect(restFloorKcal(1400)).toBe(1200);
    expect(restFloorKcal(1000)).toBe(1000);
  });
});

describe('cyclingPlan', () => {
  it('moyenne hebdomadaire égale à l’objectif de base, pour 1 à 6 jours d’entraînement', () => {
    for (let n = 1; n <= 6; n++) {
      for (const kcal of [1500, 1830, 2200, 2655, 3400]) {
        const base = { ...BASE, kcal };
        const plan = cyclingPlan(base, PRESET, n);
        expect(Math.abs(weekly(plan.training.kcal, plan.rest.kcal, n) - kcal), `n=${n} kcal=${kcal}`).toBeLessThanOrEqual(0.5);
        expect(Math.abs(plan.weekly_average_kcal - kcal)).toBeLessThanOrEqual(0.5);
        expect(plan.training.kcal).toBeGreaterThanOrEqual(kcal);
        expect(plan.rest.kcal).toBeLessThanOrEqual(kcal);
      }
    }
  });

  it('exemple : 2200 kcal, 3 jours, préréglage → 2451 / 2011 kcal, écart 440', () => {
    const plan = cyclingPlan(BASE, PRESET, 3);
    expect(plan.training.kcal).toBe(2451);
    expect(plan.rest.kcal).toBe(2011);
    expect(plan.gap_kcal).toBe(440);
    expect(plan.limited).toBe(false);
    expect(plan.training_days_per_week).toBe(3);
  });

  it('répartition « glucides » : protéines et lipides stables, glucides ±écart/4', () => {
    const plan = cyclingPlan(BASE, CUSTOM(280), 3);
    // repos = 2200 − 3·280/7 = 2080 ; entraînement = 2360.
    expect(plan.rest).toEqual({ ...BASE, kcal: 2080, carbs_g: 220 });
    expect(plan.training).toEqual({ ...BASE, kcal: 2360, carbs_g: 290 });
  });

  it('répartition proportionnelle : glucides et lipides au prorata de leur énergie, protéines stables', () => {
    const plan = cyclingPlan(BASE, CUSTOM(280, 'proportional'), 3);
    expect(plan.rest.protein_g).toBe(140);
    expect(plan.training.protein_g).toBe(140);
    expect(plan.rest.carbs_g).toBeLessThan(250);
    expect(plan.rest.fat_g).toBeLessThan(70);
    expect(plan.training.fat_g).toBeGreaterThan(70);
    // Énergie des macros ≈ énergie visée (arrondis au gramme).
    const macroKcal = (t: NutritionTargets) => 4 * t.protein_g + 4 * t.carbs_g + 9 * t.fat_g;
    expect(Math.abs(macroKcal(plan.rest) - macroKcal(BASE) - (plan.rest.kcal - BASE.kcal))).toBeLessThan(10);
    expect(Math.abs(macroKcal(plan.training) - macroKcal(BASE) - (plan.training.kcal - BASE.kcal))).toBeLessThan(10);
  });

  it('plancher d’énergie : écart réduit, jour de repos ≥ 1200 kcal et ≥ 75 %', () => {
    const base = { ...BASE, kcal: 1500, carbs_g: 170 };
    const plan = cyclingPlan(base, CUSTOM(1200), 6);
    expect(plan.limited).toBe(true);
    expect(plan.rest.kcal).toBeGreaterThanOrEqual(1200);
    expect(Math.abs(weekly(plan.training.kcal, plan.rest.kcal, 6) - 1500)).toBeLessThanOrEqual(0.5);
  });

  it('objectif ≤ 1200 kcal : aucun cyclage', () => {
    const plan = cyclingPlan({ ...BASE, kcal: 1150 }, PRESET, 3);
    expect(plan.gap_kcal).toBe(0);
    expect(plan.training.kcal).toBe(1150);
    expect(plan.rest.kcal).toBe(1150);
    expect(plan.limited).toBe(true);
  });

  it('jamais de glucides négatifs (alimentation pauvre en glucides) : plancher 50 g, puis lipides ≥ 50 %', () => {
    const lowCarb = { ...BASE, kcal: 2200, carbs_g: 60, fat_g: 140 };
    const plan = cyclingPlan(lowCarb, CUSTOM(1500), 6);
    expect(plan.rest.carbs_g).toBeGreaterThanOrEqual(50);
    expect(plan.rest.fat_g).toBeGreaterThanOrEqual(70);
    expect(plan.limited).toBe(true);
    const zeroCarb = cyclingPlan({ ...BASE, carbs_g: 0, fat_g: 0 }, PRESET, 3);
    expect(zeroCarb.rest.carbs_g).toBe(0);
    expect(zeroCarb.gap_kcal).toBe(0);
  });

  it('écart nul : objectifs identiques', () => {
    const plan = cyclingPlan(BASE, CUSTOM(0), 3);
    expect(plan.training).toEqual(BASE);
    expect(plan.rest).toEqual(BASE);
    expect(plan.limited).toBe(false);
  });
});

describe('targetsForDay', () => {
  it('base si désactivé, sinon objectifs du type du jour', () => {
    const plan = cyclingPlan(BASE, PRESET, 3);
    expect(targetsForDay(plan, BASE, 'training', false)).toBe(BASE);
    expect(targetsForDay(null, BASE, 'training', true)).toBe(BASE);
    expect(targetsForDay(plan, BASE, 'training', true)).toBe(plan.training);
    expect(targetsForDay(plan, BASE, 'rest', true)).toBe(plan.rest);
  });
});
