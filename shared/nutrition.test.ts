import { describe, expect, it } from 'vitest';
import {
  ageFromBirthDate,
  bmr,
  calorieTarget,
  computeTargets,
  macroTargets,
  scaleMacros,
  sumMacros,
  tdee,
} from './nutrition';
import type { Macros } from './types';

describe('ageFromBirthDate', () => {
  it('compte les années révolues', () => {
    expect(ageFromBirthDate('1990-06-15', '2026-06-14')).toBe(35);
    expect(ageFromBirthDate('1990-06-15', '2026-06-15')).toBe(36);
    expect(ageFromBirthDate('1990-06-15', new Date(2026, 11, 1))).toBe(36);
  });
});

describe('bmr / tdee', () => {
  it('Mifflin-St Jeor homme et femme', () => {
    expect(bmr('male', 80, 180, 30)).toBe(1780);
    expect(bmr('female', 60, 165, 25)).toBeCloseTo(1345.25);
  });
  it('facteurs d’activité', () => {
    expect(tdee(1000, 'sedentary')).toBe(1200);
    expect(tdee(1000, 'moderate')).toBe(1550);
    expect(tdee(1000, 'very_active')).toBe(1900);
  });
});

describe('calorieTarget', () => {
  it('maintien = TDEE arrondi à 10 kcal', () => {
    expect(calorieTarget({ sex: 'male', goal: 'maintain', weekly_rate_kg: 0 }, 1780, 2759).kcal).toBe(2760);
  });
  it('perte : déficit rythme × 7700 / 7', () => {
    const r = calorieTarget({ sex: 'male', goal: 'lose', weekly_rate_kg: 0.5 }, 1780, 2759);
    expect(r.kcal).toBe(2210);
    expect(r.warnings).toEqual([]);
  });
  it('perte : plancher max(BMR, 1200 femme)', () => {
    const r = calorieTarget({ sex: 'female', goal: 'lose', weekly_rate_kg: 1 }, 1345.25, 1614.3);
    expect(r.kcal).toBe(1350);
    expect(r.warnings).toHaveLength(2);
  });
  it('perte : plancher 1500 homme si BMR plus bas', () => {
    expect(calorieTarget({ sex: 'male', goal: 'lose', weekly_rate_kg: 1 }, 1300, 1800).kcal).toBe(1500);
  });
  it('prise : rythme plafonné à 0,5 kg/sem', () => {
    const r = calorieTarget({ sex: 'male', goal: 'gain', weekly_rate_kg: 1 }, 1780, 2759);
    expect(r.kcal).toBe(3310);
    expect(r.warnings).toHaveLength(1);
  });
});

describe('macroTargets', () => {
  it('protéines, lipides 25 %, glucides = reste, fibres, eau', () => {
    expect(macroTargets(2210, 80, 'lose')).toEqual({
      kcal: 2210,
      protein_g: 160,
      fat_g: 61,
      carbs_g: 255,
      fiber_g: 31,
      water_ml: 2750,
    });
  });
  it('lipides au minimum 0,6 g/kg', () => {
    expect(macroTargets(1500, 120, 'maintain').fat_g).toBe(72);
  });
  it('glucides jamais négatifs', () => {
    expect(macroTargets(1200, 150, 'lose').carbs_g).toBe(0);
  });
});

describe('computeTargets', () => {
  it('assemble âge, BMR, TDEE et objectifs', () => {
    const p = computeTargets(
      {
        sex: 'male',
        birth_date: '1996-01-01',
        height_cm: 180,
        weight_kg: 80,
        activity_level: 'moderate',
        goal: 'lose',
        weekly_rate_kg: 0.5,
      },
      '2026-12-01',
    );
    expect(p.age).toBe(30);
    expect(p.bmr).toBe(1780);
    expect(p.tdee).toBe(2759);
    expect(p.targets.kcal).toBe(2210);
  });
});

describe('scaleMacros / sumMacros', () => {
  const per100: Macros & { micros: { iron_mg: number } } = {
    kcal: 200,
    protein_g: 10,
    carbs_g: 30,
    fat_g: 5,
    fiber_g: 2,
    sugars_g: null,
    sat_fat_g: 1.5,
    salt_g: 0.3,
    micros: { iron_mg: 1.2 },
  };

  it('met à l’échelle pour la quantité, null conservé', () => {
    const s = scaleMacros(per100, 150);
    expect(s).toEqual({
      kcal: 300,
      protein_g: 15,
      carbs_g: 45,
      fat_g: 7.5,
      fiber_g: 3,
      sugars_g: null,
      sat_fat_g: 2.25,
      salt_g: 0.45,
      micros: { iron_mg: 1.8 },
    });
  });

  it('additionne, null seulement si toutes les valeurs sont null', () => {
    const a = scaleMacros(per100, 100);
    const b = scaleMacros({ ...per100, sugars_g: 4, micros: {} }, 50);
    const t = sumMacros([a, b]);
    expect(t.kcal).toBe(300);
    expect(t.sugars_g).toBe(2);
    expect(t.micros).toEqual({ iron_mg: 1.2 });
    expect(sumMacros([]).fiber_g).toBeNull();
    expect(sumMacros([]).kcal).toBe(0);
  });
});
