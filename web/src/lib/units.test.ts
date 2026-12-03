import { describe, expect, it } from 'vitest';
import {
  cmToFtIn,
  cmToIn,
  cToF,
  displayUnit,
  flOzToMl,
  fromDisplay,
  ftInToCm,
  fToC,
  gToOz,
  ozToG,
  inToCm,
  kcalToKj,
  kgToLb,
  kjToKcal,
  lbToKg,
  mlToFlOz,
  roundTo,
  toDisplay,
  type Quantity,
  type UnitPreferences,
} from './units';

const IMPERIAL: UnitPreferences = { system: 'imperial', energy: 'kj' };
const METRIC: UnitPreferences = { system: 'metric', energy: 'kcal' };

describe('conversions de référence', () => {
  it('kg ↔ lb (livre internationale)', () => {
    expect(kgToLb(1)).toBeCloseTo(2.20462262, 8);
    expect(lbToKg(1)).toBe(0.45359237);
    expect(roundTo(kgToLb(72.5), 1)).toBe(159.8);
  });
  it('cm ↔ in, ft/in', () => {
    expect(cmToIn(2.54)).toBe(1);
    expect(inToCm(12)).toBeCloseTo(30.48, 10);
    expect(cmToFtIn(180)).toEqual({ ft: 5, in: 11 });
    expect(cmToFtIn(182.88)).toEqual({ ft: 6, in: 0 });
    // 12 pouces après arrondi → reporté sur les pieds.
    expect(cmToFtIn(182.7)).toEqual({ ft: 6, in: 0 });
    expect(cmToFtIn(175, 1)).toEqual({ ft: 5, in: 8.9 });
    expect(ftInToCm(5, 11)).toBeCloseTo(180.34, 10);
  });
  it('ml ↔ fl oz (US)', () => {
    expect(mlToFlOz(29.5735295625)).toBe(1);
    expect(roundTo(mlToFlOz(250), 1)).toBe(8.5);
    expect(flOzToMl(16)).toBeCloseTo(473.176, 3);
  });
  it('°C ↔ °F', () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    expect(cToF(-40)).toBe(-40);
    expect(fToC(98.6)).toBeCloseTo(37, 10);
  });
  it('kcal ↔ kJ (4,184)', () => {
    expect(kcalToKj(1)).toBe(4.184);
    expect(kcalToKj(2000)).toBe(8368);
    expect(kjToKcal(4184)).toBe(1000);
  });
  it('portions : grammes ↔ onces (avoirdupois)', () => {
    expect(gToOz(28.349523125)).toBe(1);
    expect(ozToG(4)).toBeCloseTo(113.4, 1);
  });
  it('arrondi sans « -0 »', () => {
    expect(Object.is(roundTo(-0.04, 1), 0)).toBe(true);
    expect(roundTo(1.25, 1)).toBe(1.3);
  });
});

describe('affichage selon les préférences', () => {
  const quantities: Quantity[] = ['weight', 'mass', 'length', 'height', 'volume', 'energy', 'temperature'];

  it('métrique : valeurs et unités inchangées', () => {
    for (const q of quantities) expect(toDisplay(q, 42, METRIC)).toBe(42);
    expect(quantities.map((q) => displayUnit(q, METRIC))).toEqual(['kg', 'g', 'cm', 'cm', 'ml', 'kcal', '°C']);
  });

  it('impérial + kJ : unités', () => {
    expect(quantities.map((q) => displayUnit(q, IMPERIAL))).toEqual(['lb', 'oz', 'in', 'in', 'fl oz', 'kJ', '°F']);
    expect(displayUnit('energy', { system: 'imperial', energy: 'kcal' })).toBe('kcal');
  });

  it.each(quantities)('aller-retour sans perte (%s)', (q) => {
    for (const v of [0, 0.5, 1, 37.2, 72.5, 180, 2500, 1e4]) {
      expect(fromDisplay(q, toDisplay(q, v, IMPERIAL), IMPERIAL)).toBeCloseTo(v, 9);
    }
  });

  it('aller-retour après arrondi d’affichage : écart borné par la demi-unité affichée', () => {
    // 72,5 kg → 159,8 lb (affiché) → 72,48 kg : écart < 0,05 lb.
    const kg = fromDisplay('weight', roundTo(toDisplay('weight', 72.5, IMPERIAL), 1), IMPERIAL);
    expect(Math.abs(kg - 72.5)).toBeLessThan(lbToKg(0.05) + 1e-9);
    const ml = fromDisplay('volume', roundTo(toDisplay('volume', 250, IMPERIAL), 1), IMPERIAL);
    expect(Math.abs(ml - 250)).toBeLessThan(flOzToMl(0.05) + 1e-9);
  });
});
