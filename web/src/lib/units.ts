/**
 * Unités d'affichage (phase 12). Stockage et calculs TOUJOURS en métrique (g, kg, ml, cm, kcal, °C) ;
 * l'affichage et la saisie suivent la préférence de l'utilisateur (`unit_system`, `energy_unit`).
 *
 * Conventions : livre internationale (0,45359237 kg), pouce (2,54 cm), once liquide US (29,5735295625 ml),
 * kcal thermochimique (4,184 kJ). Les grammes des nutriments restent en grammes (usage international).
 */
import type { UnitSystem, UserPreferences } from '@shared/types';

export const KG_PER_LB = 0.45359237;
export const CM_PER_IN = 2.54;
export const IN_PER_FT = 12;
export const ML_PER_FL_OZ = 29.5735295625;
export const G_PER_OZ = 28.349523125;
export const KJ_PER_KCAL = 4.184;
/** Mile international et pied (phase 18, cardio). */
export const M_PER_MI = 1609.344;
export const M_PER_FT = 0.3048;

export const kgToLb = (kg: number): number => kg / KG_PER_LB;
export const lbToKg = (lb: number): number => lb * KG_PER_LB;
export const cmToIn = (cm: number): number => cm / CM_PER_IN;
export const inToCm = (inches: number): number => inches * CM_PER_IN;
export const mlToFlOz = (ml: number): number => ml / ML_PER_FL_OZ;
export const flOzToMl = (oz: number): number => oz * ML_PER_FL_OZ;
/** Grammes → onces (avoirdupois), pour les quantités d'ingrédients en impérial. */
export const gToOz = (g: number): number => g / G_PER_OZ;
export const cToF = (c: number): number => (c * 9) / 5 + 32;
export const fToC = (f: number): number => ((f - 32) * 5) / 9;
export const ozToG = (oz: number): number => oz * G_PER_OZ;
export const kcalToKj = (kcal: number): number => kcal * KJ_PER_KCAL;
export const kjToKcal = (kj: number): number => kj / KJ_PER_KCAL;
export const mToKm = (m: number): number => m / 1000;
export const mToMi = (m: number): number => m / M_PER_MI;
export const miToM = (mi: number): number => mi * M_PER_MI;
export const mToFt = (m: number): number => m / M_PER_FT;
export const ftToM = (ft: number): number => ft * M_PER_FT;

/** 180 cm → { ft: 5, in: 10.9 } (pouces arrondis à `inDecimals` ; 12 pouces reportés sur les pieds). */
export function cmToFtIn(cm: number, inDecimals = 0): { ft: number; in: number } {
  const total = cmToIn(Math.max(0, cm));
  let ft = Math.floor(total / IN_PER_FT);
  const factor = 10 ** inDecimals;
  let inches = Math.round((total - ft * IN_PER_FT) * factor) / factor;
  if (inches >= IN_PER_FT) {
    ft += 1;
    inches -= IN_PER_FT;
  }
  return { ft, in: inches };
}

export const ftInToCm = (ft: number, inches: number): number => inToCm(ft * IN_PER_FT + inches);

/**
 * Grandeurs convertibles. `length` : mensurations (cm ↔ in) ; `height` : taille (cm ↔ ft + in) ;
 * `mass` : portions d'aliments (g ↔ oz ; les nutriments restent en grammes). Phase 18 (cardio) : `distance`
 * (stockée en mètres, affichée en km ↔ mi) et `elevation` (dénivelé, m ↔ ft).
 */
export type Quantity = 'weight' | 'mass' | 'length' | 'height' | 'volume' | 'energy' | 'temperature' | 'distance' | 'elevation';

export interface UnitPreferences {
  system: UnitSystem;
  energy: UserPreferences['energy_unit'];
}

export const METRIC: UnitPreferences = { system: 'metric', energy: 'kcal' };

/**
 * Choix impérial / kJ ouvert aux utilisateurs (docs/DECISIONS.md, phase 13 : tous les écrans affichent et
 * saisissent dans les unités de l'utilisateur). Le serveur, les notifications push et les e-mails restent en
 * métrique (limite connue, voir docs/DECISIONS.md).
 */
export const UNIT_CHOICE_ENABLED = true;

let currentUnits: UnitPreferences = METRIC;
/** Unités courantes (posées par les préférences, voir `src/app/appearance.ts`). */
export function getUnitPreferences(): UnitPreferences {
  return currentUnits;
}
export function setUnitPreferences(u: UnitPreferences): void {
  currentUnits = u;
}
export function unitPreferencesOf(
  p: Pick<UserPreferences, 'unit_system' | 'energy_unit'>,
  choiceEnabled: boolean = UNIT_CHOICE_ENABLED,
): UnitPreferences {
  if (!choiceEnabled) return METRIC;
  return { system: p.unit_system, energy: p.energy_unit };
}

/** Symbole de l'unité d'affichage (`height` impérial : saisie en pieds + pouces, symbole des pouces). */
export function displayUnit(q: Quantity, u: UnitPreferences = currentUnits): string {
  const imperial = u.system === 'imperial';
  switch (q) {
    case 'weight':
      return imperial ? 'lb' : 'kg';
    case 'mass':
      return imperial ? 'oz' : 'g';
    case 'length':
    case 'height':
      return imperial ? 'in' : 'cm';
    case 'volume':
      return imperial ? 'fl oz' : 'ml';
    case 'energy':
      return u.energy === 'kj' ? 'kJ' : 'kcal';
    case 'temperature':
      return imperial ? '°F' : '°C';
    case 'distance':
      return imperial ? 'mi' : 'km';
    case 'elevation':
      return imperial ? 'ft' : 'm';
  }
}

/** Valeur métrique → valeur dans l'unité d'affichage. */
export function toDisplay(q: Quantity, metric: number, u: UnitPreferences = currentUnits): number {
  const imperial = u.system === 'imperial';
  switch (q) {
    case 'weight':
      return imperial ? kgToLb(metric) : metric;
    case 'mass':
      return imperial ? gToOz(metric) : metric;
    case 'length':
    case 'height':
      return imperial ? cmToIn(metric) : metric;
    case 'volume':
      return imperial ? mlToFlOz(metric) : metric;
    case 'energy':
      return u.energy === 'kj' ? kcalToKj(metric) : metric;
    case 'temperature':
      return imperial ? cToF(metric) : metric;
    case 'distance':
      return imperial ? mToMi(metric) : mToKm(metric);
    case 'elevation':
      return imperial ? mToFt(metric) : metric;
  }
}

/** Valeur saisie dans l'unité d'affichage → valeur métrique (stockage). */
export function fromDisplay(q: Quantity, value: number, u: UnitPreferences = currentUnits): number {
  const imperial = u.system === 'imperial';
  switch (q) {
    case 'weight':
      return imperial ? lbToKg(value) : value;
    case 'mass':
      return imperial ? ozToG(value) : value;
    case 'length':
    case 'height':
      return imperial ? inToCm(value) : value;
    case 'volume':
      return imperial ? flOzToMl(value) : value;
    case 'energy':
      return u.energy === 'kj' ? kjToKcal(value) : value;
    case 'temperature':
      return imperial ? fToC(value) : value;
    case 'distance':
      return imperial ? miToM(value) : value * 1000;
    case 'elevation':
      return imperial ? ftToM(value) : value;
  }
}

/** Décimales d'affichage par défaut selon la grandeur et l'unité. */
export function defaultDecimals(q: Quantity, u: UnitPreferences = currentUnits): number {
  const imperial = u.system === 'imperial';
  switch (q) {
    case 'weight':
    case 'mass':
      return 1;
    case 'length':
    case 'height':
      return imperial ? 1 : 1;
    case 'volume':
      return imperial ? 1 : 0;
    case 'energy':
      return 0;
    case 'temperature':
      return 1;
    case 'distance':
      return 2;
    case 'elevation':
      return 0;
  }
}

/** Arrondi à `decimals` décimales sans « -0 ». */
export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  const r = Math.round(value * f) / f;
  return Object.is(r, -0) ? 0 : r;
}
