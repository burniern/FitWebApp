import { describe, expect, it } from 'vitest';
import type { Food, Macros } from '@shared/types';
import {
  mealForTime,
  foodPer100,
  isMeal,
  itemsTotals,
  manualPer100,
  originForFood,
  per100Error,
  previewFor,
  quantityError,
  quantityShortcuts,
  quickAddEntry,
  toMealLabel,
} from './nutrition';

const per100: Macros = {
  kcal: 52,
  protein_g: 0.3,
  carbs_g: 11.4,
  fat_g: 0.2,
  fiber_g: 2.4,
  sugars_g: 10.3,
  sat_fat_g: null,
  salt_g: 0,
};

const food = (over: Partial<Food> = {}): Food => ({
  id: 1,
  dish: false,
  serving_source: null,
  source: 'swiss',
  source_id: null,
  barcode: null,
  name: 'Pomme',
  brand: null,
  category: null,
  serving_g: null,
  serving_label: null,
  micros: { vit_c_mg: 5 },
  favorite: false,
  ...per100,
  ...over,
});

describe('libellés de repas', () => {
  it('accorde « au » / « aux »', () => {
    expect(toMealLabel('breakfast')).toBe('au petit-déjeuner');
    expect(toMealLabel('lunch')).toBe('au dîner');
    expect(toMealLabel('dinner')).toBe('au souper');
    expect(toMealLabel('snack')).toBe('aux collations');
  });
  it('valide les clés et propose un repas selon l’heure', () => {
    expect(isMeal('lunch')).toBe(true);
    expect(isMeal('brunch')).toBe(false);
    expect(isMeal(null)).toBe(false);
    const at = (h: number) => new Date(2026, 11, 1, h, 0);
    expect(mealForTime(at(7), null)).toBe('breakfast');
    expect(mealForTime(at(12), null)).toBe('lunch');
    expect(mealForTime(at(16), null)).toBe('snack');
    expect(mealForTime(at(19), null)).toBe('dinner');
  });
});

describe('quantités', () => {
  it('raccourcis : portion en premier puis 50/100/150/200 g sans doublon', () => {
    expect(quantityShortcuts(food()).map((s) => s.grams)).toEqual([50, 100, 150, 200]);
    const s = quantityShortcuts(food({ serving_g: 30, serving_label: '1 tranche (30 g)' }));
    expect(s[0]).toEqual({ serving: '1 tranche (30 g)', grams: 30 });
    expect(s[1]).toEqual({ serving: null, grams: 50 });
    expect(quantityShortcuts(food({ serving_g: 100 })).map((x) => x.grams)).toEqual([100, 50, 150, 200]);
    expect(quantityShortcuts(food({ source: 'recipe', serving_g: 350, serving_label: 'x' }))[0]?.serving).toBe('1 portion');
  });

  it('raccourcis en impérial : 1, 2, 4 et 8 oz convertis en grammes', () => {
    const imperial = { system: 'imperial', energy: 'kcal' } as const;
    expect(quantityShortcuts(food(), imperial).map((s) => Math.round(s.grams * 10) / 10)).toEqual([28.3, 56.7, 113.4, 226.8]);
  });

  it('aperçu recalculé pour la quantité, micros compris', () => {
    const p = previewFor(foodPer100(food()), 150);
    expect(p?.kcal).toBe(78);
    expect(p?.carbs_g).toBe(17.1);
    expect(p?.sat_fat_g).toBeNull();
    expect(p?.micros.vit_c_mg).toBe(7.5);
    expect(previewFor(per100, 0)).toBeNull();
    expect(previewFor(per100, null)).toBeNull();
    expect(previewFor(per100, 6000)).toBeNull();
  });

  it('messages d’erreur de quantité', () => {
    expect(quantityError(null)).toMatch(/quantité/);
    expect(quantityError(0)).toMatch(/supérieure à 0/);
    expect(quantityError(5001)).toMatch(/5.000\sg/);
    expect(quantityError(120)).toBeNull();
  });

  it('origine selon la source', () => {
    expect(originForFood(food(), 'search')).toBe('search');
    expect(originForFood(food(), 'barcode')).toBe('barcode');
    expect(originForFood(food({ source: 'recipe' }), 'search')).toBe('recipe');
  });
});

describe('saisie manuelle', () => {
  const values = { kcal: 300, protein_g: 15, carbs_g: 30, fat_g: 12, fiber_g: null, sugars_g: 6, sat_fat_g: null, salt_g: null };

  it('convertit des valeurs « pour la quantité » en valeurs pour 100 g', () => {
    const { per100: p, error } = manualPer100(values, 250, 'portion');
    expect(error).toBeNull();
    expect(p).toEqual({ kcal: 120, protein_g: 6, carbs_g: 12, fat_g: 4.8, fiber_g: null, sugars_g: 2.4, sat_fat_g: null, salt_g: null });
  });

  it('garde les valeurs « pour 100 g » telles quelles, macros vides = 0', () => {
    const { per100: p } = manualPer100({ ...values, protein_g: null }, 250, 'per100');
    expect(p.kcal).toBe(300);
    expect(p.protein_g).toBe(0);
  });

  it('signale des valeurs incohérentes (petite quantité)', () => {
    expect(manualPer100(values, 20, 'portion').error).toMatch(/1.000\skcal/);
    expect(per100Error({ ...per100, protein_g: 120 })).toMatch(/100 g de nutriment/);
    expect(per100Error({ ...per100, fat_g: -1 })).toMatch(/négatives/);
  });

  it('ajout rapide : quantité fictive donnant exactement les kcal', () => {
    expect(quickAddEntry(450)).toMatchObject({ quantity_g: 100, per100: { kcal: 450, protein_g: 0 } });
    const big = quickAddEntry(2500);
    expect(big.per100.kcal).toBeLessThanOrEqual(1000);
    expect((big.per100.kcal * big.quantity_g) / 100).toBeCloseTo(2500, 1);
  });
});

describe('itemsTotals', () => {
  it('additionne les éléments et ignore les quantités invalides', () => {
    const t = itemsTotals([
      { quantity_g: 200, per100 },
      { quantity_g: 50, per100: { ...per100, kcal: 400, protein_g: 10 } },
      { quantity_g: null, per100: { ...per100, kcal: 999 } },
    ]);
    expect(t.kcal).toBe(304);
    expect(t.protein_g).toBe(5.6);
  });
});
