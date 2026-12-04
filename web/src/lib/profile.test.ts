import { describe, expect, it } from 'vitest';
import {
  draftToInput,
  EMPTY_DRAFT,
  macroSplit,
  validateBody,
  validateGoal,
  validateSexBirth,
  validateTargets,
  type ProfileDraft,
} from './profile';

const valid: ProfileDraft = {
  sex: 'female',
  birth_date: '1990-05-10',
  height_cm: 168,
  weight_kg: 64.5,
  activity_level: 'moderate',
  goal: 'lose',
  weekly_rate_kg: 0.5,
};

describe('validation du profil', () => {
  it('signale les champs manquants en français', () => {
    expect(validateSexBirth(EMPTY_DRAFT, '2026-12-01')).toEqual({
      sex: 'Choisissez votre sexe (utilisé pour le calcul du métabolisme).',
      birth_date: 'Indiquez votre date de naissance.',
    });
    expect(validateBody(EMPTY_DRAFT)).toEqual({ height_cm: 'Indiquez votre taille.', weight_kg: 'Indiquez votre poids.' });
  });

  it('refuse un âge hors limites et une date future', () => {
    expect(validateSexBirth({ ...valid, birth_date: '2020-01-01' }, '2026-12-01').birth_date).toBe('Âge minimum : 14 ans.');
    expect(validateSexBirth({ ...valid, birth_date: '2027-01-01' }, '2026-12-01').birth_date).toMatch(/futur/);
  });

  it('refuse des mesures aberrantes', () => {
    expect(validateBody({ ...valid, height_cm: 50, weight_kg: 400 })).toEqual({
      height_cm: 'La taille doit être comprise entre 100\u00a0cm et 250\u00a0cm.',
      weight_kg: 'Le poids doit être compris entre 30\u00a0kg et 300\u00a0kg.',
    });
  });

  it('exige un rythme pour la perte et la prise, pas pour le maintien', () => {
    expect(validateGoal({ ...valid, weekly_rate_kg: 0 }).weekly_rate_kg).toBe('Choisissez un rythme de perte.');
    expect(validateGoal({ ...valid, goal: 'gain', weekly_rate_kg: 0.75 }).weekly_rate_kg).toBe('Choisissez un rythme de prise.');
    expect(validateGoal({ ...valid, goal: 'maintain', weekly_rate_kg: 0 })).toEqual({});
  });

  it('convertit un brouillon complet (rythme 0 en maintien)', () => {
    expect(draftToInput(EMPTY_DRAFT)).toBeNull();
    expect(draftToInput({ ...valid, goal: 'maintain', weekly_rate_kg: 0.5 })).toMatchObject({ goal: 'maintain', weekly_rate_kg: 0 });
  });
});

describe('macroSplit', () => {
  it('calcule la part des kcal avec 4/4/9 kcal par g', () => {
    const s = macroSplit({ kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60 });
    // 600 + 800 + 540 = 1940 kcal
    expect(s).toEqual({ macroKcal: 1940, protein_pct: 30, carbs_pct: 40, fat_pct: 27, diff_kcal: 60 });
  });

  it('se rapporte au total des macros si kcal = 0', () => {
    const s = macroSplit({ kcal: 0, protein_g: 100, carbs_g: 100, fat_g: 0 });
    expect(s.protein_pct).toBe(50);
    expect(s.carbs_pct).toBe(50);
  });

  it('gère des valeurs nulles', () => {
    expect(macroSplit({ kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 })).toMatchObject({ protein_pct: 0, macroKcal: 0 });
  });
});

describe('validateTargets', () => {
  it('valide les objectifs manuels', () => {
    expect(
      validateTargets({ kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60, fiber_g: 30, water_ml: 2500 }),
    ).toEqual({});
    const e = validateTargets({ kcal: 300, protein_g: null, carbs_g: 200, fat_g: 60, fiber_g: 30, water_ml: 100 });
    expect(Object.keys(e).sort()).toEqual(['kcal', 'protein_g', 'water_ml']);
  });
});
