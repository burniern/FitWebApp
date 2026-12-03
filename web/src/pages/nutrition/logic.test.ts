import { describe, expect, it } from 'vitest';
import type { DiarySummaryDay, Food } from '@shared/types';
import { kcalRemaining, mealForTime } from '../../components/dashboard/logic';
import { itemFromFood, recipeTotals } from './recipeMath';
import { fillDays, isOnTarget, kcalTicks, nutritionStats } from './summaryStats';

const at = (h: number, m: number) => new Date(2026, 11, 1, h, m);

describe('mealForTime', () => {
  it('choisit le repas selon l’heure', () => {
    expect(mealForTime(at(7, 0), null)).toBe('breakfast');
    expect(mealForTime(at(10, 29), null)).toBe('breakfast');
    expect(mealForTime(at(10, 30), null)).toBe('lunch');
    expect(mealForTime(at(14, 29), null)).toBe('lunch');
    expect(mealForTime(at(14, 30), null)).toBe('snack');
    expect(mealForTime(at(17, 29), null)).toBe('snack');
    expect(mealForTime(at(17, 30), null)).toBe('dinner');
    expect(mealForTime(at(23, 59), null)).toBe('dinner');
  });
});

describe('kcalRemaining', () => {
  it('positif sous l’objectif, négatif au-delà', () => {
    expect(kcalRemaining(1500.4, 2210)).toBe(710);
    expect(kcalRemaining(2330, 2210)).toBe(-120);
  });
});

const per100 = (kcal: number, p: number, c: number, f: number) => ({
  kcal,
  protein_g: p,
  carbs_g: c,
  fat_g: f,
  fiber_g: null,
  sugars_g: null,
  sat_fat_g: null,
  salt_g: null,
});

describe('recipeTotals', () => {
  it('calcule total, par portion et pour 100 g', () => {
    const t = recipeTotals(
      [
        { quantity_g: 200, per100: per100(350, 12, 70, 2) }, // pâtes : 700 kcal
        { quantity_g: 300, per100: per100(100, 20, 0, 2) }, // poulet : 300 kcal
      ],
      4,
    );
    expect(t.total_g).toBe(500);
    expect(t.total.kcal).toBe(1000);
    expect(t.per_serving.kcal).toBe(250);
    expect(t.per_serving.quantity_g).toBe(125);
    expect(t.per_serving.protein_g).toBe(21); // (24 + 60) / 4
    expect(t.per100.kcal).toBe(200);
    expect(t.per100.fat_g).toBe(2);
  });

  it('ignore les quantités nulles et gère une liste vide', () => {
    const t = recipeTotals([{ quantity_g: 0, per100: per100(100, 0, 0, 0) }], 2);
    expect(t.total_g).toBe(0);
    expect(t.per_serving.kcal).toBe(0);
    expect(t.per100.kcal).toBe(0);
  });

  it('crée un ingrédient depuis un aliment (portion par défaut)', () => {
    const food = {
      id: 7,
      name: 'Yaourt',
      brand: 'Marque',
      serving_g: 125,
      micros: {},
      ...per100(60, 4, 5, 3),
    } as unknown as Food;
    const it = itemFromFood(food);
    expect(it).toEqual({ food_id: 7, name: 'Yaourt (Marque)', quantity_g: 125, per100: per100(60, 4, 5, 3) });
  });
});

const day = (date: string, kcal: number, water_ml = 0): DiarySummaryDay => ({
  date,
  kcal,
  protein_g: kcal / 20,
  carbs_g: kcal / 10,
  fat_g: kcal / 40,
  water_ml,
});

describe('nutritionStats', () => {
  it('moyennes sur les jours saisis et jours dans l’objectif (±10 %)', () => {
    const s = nutritionStats([day('2026-11-28', 2000, 1500), day('2026-11-29', 2300), day('2026-11-30', 1600, 2500)], 2000);
    expect(s.loggedDays).toBe(3);
    expect(s.avg?.kcal).toBe(1966.6666666666667);
    expect(s.avg?.protein_g).toBeCloseTo(98.33, 2);
    expect(s.avg?.water_ml).toBe(2000);
    expect(s.onTargetDays).toBe(1);
  });

  it('sans données ni objectif', () => {
    expect(nutritionStats([], null)).toEqual({ loggedDays: 0, avg: null, onTargetDays: null });
  });

  it('isOnTarget et fillDays', () => {
    expect(isOnTarget(2200, 2000)).toBe(true);
    expect(isOnTarget(2201, 2000)).toBe(false);
    expect(isOnTarget(1800, 2000)).toBe(true);
    const filled = fillDays([day('2026-11-30', 1500)], '2026-11-28', '2026-12-01');
    expect(filled.map((d) => [d.date, d.kcal])).toEqual([
      ['2026-11-28', 0],
      ['2026-11-29', 0],
      ['2026-11-30', 1500],
      ['2026-12-01', 0],
    ]);
  });

  it('kcalTicks : 5 graduations régulières couvrant le maximum + 10 %', () => {
    expect(kcalTicks(2210)).toEqual([0, 750, 1500, 2250, 3000]);
    expect(kcalTicks(1800)).toEqual([0, 500, 1000, 1500, 2000]);
    expect(kcalTicks(0)).toEqual([0, 50, 100, 150, 200]);
    for (const m of [350, 1234, 2431, 4999, 12000]) {
      const t = kcalTicks(m);
      expect(t).toHaveLength(5);
      expect(t[4]!).toBeGreaterThanOrEqual(m * 1.1);
    }
  });
});
