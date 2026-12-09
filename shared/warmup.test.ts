import { describe, expect, it } from 'vitest';
import type { LoadSource } from './coach';
import { barWeightKg, LB_IN_KG, roundToUnitStep, warmupPlan } from './warmup';

const DEFAULT_BAR: LoadSource = { kind: 'default', step_kg: 2.5, min_kg: 0 };
const toLb = (kg: number) => Math.round((kg / LB_IN_KG) * 10) / 10;

describe('warmupPlan — barre', () => {
  it('100 kg sans matériel (métrique) : barre ×10, 40 ×5, 60 ×3, 80 ×1', () => {
    expect(warmupPlan(100, DEFAULT_BAR, { unit: 'metric', barbell: true })).toEqual([
      { weight_kg: 20, reps: 10, pct: null },
      { weight_kg: 40, reps: 5, pct: 0.4 },
      { weight_kg: 60, reps: 3, pct: 0.6 },
      { weight_kg: 80, reps: 1, pct: 0.8 },
    ]);
  });
  it('arrondi au pas de 2,5 kg (charge la plus proche)', () => {
    const plan = warmupPlan(87.5, DEFAULT_BAR, { unit: 'metric', barbell: true });
    expect(plan.map((s) => s.weight_kg)).toEqual([20, 35, 52.5, 70]);
  });
  it('impérial sans matériel : barre de 45 lb et pas de 5 lb, stockage en kg', () => {
    const plan = warmupPlan(225 * LB_IN_KG, DEFAULT_BAR, { unit: 'imperial', barbell: true });
    expect(plan.map((s) => toLb(s.weight_kg))).toEqual([45, 90, 135, 180]);
    expect(plan[0]!.weight_kg).toBeCloseTo(20.412, 3);
  });
  it('barre et disques configurés : charges réalisables uniquement', () => {
    const src: LoadSource = { kind: 'barbell', bar_kg: 20, plates_kg: [{ kg: 10, pairs: 2 }, { kg: 5, pairs: 1 }] };
    // Réalisable : 20, 30, 40, 50, 60, 70. Travail 70 kg → 40 % = 28 → 30 ; 60 % = 42 → 40 ; 80 % = 56 → 60.
    expect(warmupPlan(70, src, { unit: 'metric', barbell: true }).map((s) => s.weight_kg)).toEqual([20, 30, 40, 60]);
  });
  it('charge légère : étapes en double ou sous la barre omises', () => {
    expect(warmupPlan(40, DEFAULT_BAR, { unit: 'metric', barbell: true }).map((s) => [s.weight_kg, s.reps])).toEqual([
      [20, 10],
      [25, 3],
      [32.5, 1],
    ]);
    expect(warmupPlan(20, DEFAULT_BAR, { unit: 'metric', barbell: true })).toEqual([]);
    expect(warmupPlan(22.5, DEFAULT_BAR, { unit: 'metric', barbell: true })).toEqual([{ weight_kg: 20, reps: 10, pct: null }]);
  });
  it('poids de la barre : configurée, sinon 20 kg / 45 lb', () => {
    expect(barWeightKg({ kind: 'barbell', bar_kg: 15, plates_kg: [] }, 'metric')).toBe(15);
    expect(barWeightKg(DEFAULT_BAR, 'metric')).toBe(20);
    expect(barWeightKg(DEFAULT_BAR, 'imperial')).toBeCloseTo(20.412, 3);
  });
});

describe('warmupPlan — autres charges', () => {
  it('haltères fixes : 40 % ×10, 60 % ×3, 80 % ×1 sur les poids disponibles', () => {
    const src: LoadSource = { kind: 'dumbbells', mode: 'fixed', weights_kg: [4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30] };
    expect(warmupPlan(30, src, { unit: 'metric', barbell: false })).toEqual([
      { weight_kg: 12, reps: 10, pct: 0.4 },
      { weight_kg: 18, reps: 3, pct: 0.6 },
      { weight_kg: 24, reps: 1, pct: 0.8 },
    ]);
  });
  it('machine : pas de la machine', () => {
    const src: LoadSource = { kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 140 };
    expect(warmupPlan(70, src, { unit: 'metric', barbell: false }).map((s) => s.weight_kg)).toEqual([28, 42, 56]);
  });
  it('sous 20 kg, poids du corps, élastiques ou charge inconnue : rien', () => {
    expect(warmupPlan(18, { kind: 'default', step_kg: 2, min_kg: 0 }, { unit: 'metric', barbell: false })).toEqual([]);
    expect(warmupPlan(80, { kind: 'bodyweight', added_weights_kg: [10] }, { unit: 'metric', barbell: false })).toEqual([]);
    expect(warmupPlan(80, { kind: 'bands', levels: ['a'] }, { unit: 'metric', barbell: false })).toEqual([]);
    expect(warmupPlan(null, DEFAULT_BAR, { unit: 'metric', barbell: true })).toEqual([]);
  });
});

describe('roundToUnitStep', () => {
  it('métrique : multiple du pas ; impérial : multiple de 5 lb', () => {
    expect(roundToUnitStep(41.3, 2.5, 'metric')).toBe(42.5);
    expect(roundToUnitStep(41.3, 0, 'metric')).toBe(42.5);
    expect(toLb(roundToUnitStep(41.3, 2.5, 'imperial'))).toBe(90);
  });
});
