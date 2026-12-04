import { describe, expect, it } from 'vitest';
import type { UnitPreferences } from './units';
import {
  fromWeightInput,
  toWeightInput,
  volumeText,
  weightDelta,
  weightInputDecimals,
  weightNum,
  weightText,
  weightUnit,
  weightValue,
} from './weight';

const METRIC: UnitPreferences = { system: 'metric', energy: 'kcal' };
const IMPERIAL: UnitPreferences = { system: 'imperial', energy: 'kcal' };
const NBSP = ' ';

describe('charges en kg (métrique)', () => {
  it('affiche au gramme près sans zéros inutiles, espace insécable', () => {
    expect(weightUnit(METRIC)).toBe('kg');
    expect(weightNum(62.5, METRIC)).toBe('62,5');
    expect(weightNum(1.25, METRIC)).toBe('1,25');
    expect(weightText(60, METRIC)).toBe(`60${NBSP}kg`);
    expect(weightValue(61.2349, METRIC)).toBe(61.235);
  });

  it('écarts signés et volume arrondi', () => {
    expect(weightDelta(2.5, METRIC)).toBe(`+2,5${NBSP}kg`);
    expect(weightDelta(-5, METRIC)).toBe(`−5${NBSP}kg`);
    expect(weightDelta(0, METRIC)).toBe(`0${NBSP}kg`);
    expect(volumeText(12340.4, METRIC)).toMatch(/^12.340 kg$/);
  });

  it('saisie : valeur inchangée, 2 décimales', () => {
    expect(weightInputDecimals(METRIC)).toBe(2);
    expect(toWeightInput(62.5, METRIC)).toBe(62.5);
    expect(fromWeightInput(62.5, METRIC)).toBe(62.5);
    expect(toWeightInput(null, METRIC)).toBeNull();
    expect(fromWeightInput(null, METRIC)).toBeNull();
  });
});

describe('charges en livres (impérial)', () => {
  it('affiche en lb arrondies au 0,5 lb', () => {
    expect(weightUnit(IMPERIAL)).toBe('lb');
    expect(weightValue(60, IMPERIAL)).toBe(132.5); // 132,277 lb
    expect(weightText(60, IMPERIAL)).toBe(`132,5${NBSP}lb`);
    expect(weightText(20, IMPERIAL)).toBe(`44${NBSP}lb`); // 44,09 lb
    expect(weightDelta(2.5, IMPERIAL)).toBe(`+5,5${NBSP}lb`);
    // Disque de 1,25 kg ≈ 2,76 lb : l'affichage ne tombe pas juste (décision phase 13).
    expect(weightNum(1.25, IMPERIAL)).toBe('3');
  });

  it('volume converti en lb', () => {
    expect(volumeText(1000, IMPERIAL)).toMatch(/^2.205 lb$/);
  });

  it('saisie en lb → stockage en kg (3 décimales), aller-retour stable', () => {
    expect(weightInputDecimals(IMPERIAL)).toBe(1);
    const kg = fromWeightInput(135, IMPERIAL)!;
    expect(kg).toBe(61.235);
    expect(toWeightInput(kg, IMPERIAL)).toBe(135);
    expect(weightText(kg, IMPERIAL)).toBe(`135${NBSP}lb`);
    for (const lb of [45, 95.5, 225, 315.5]) {
      expect(toWeightInput(fromWeightInput(lb, IMPERIAL), IMPERIAL)).toBe(lb);
    }
  });
});
