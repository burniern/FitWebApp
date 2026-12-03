/**
 * Charges d'entraînement dans l'unité de l'utilisateur (phase 13). Stockage et calculs du coach TOUJOURS en kg ;
 * seul l'affichage et la saisie passent en livres si l'utilisateur a choisi l'impérial.
 *
 * - kg : au gramme près, sans zéros inutiles (« 62,5 », « 1,25 ») ;
 * - lb : arrondi d'affichage à 0,5 lb (« 137,5 lb ») — les disques et pas en kg ne tombent pas juste en livres
 *   (1,25 kg ≈ 2,76 lb affiché « 3 lb ») : voir docs/DECISIONS.md (phase 13).
 * - saisie en lb : convertie en kg (3 décimales) ; l'aller-retour 135 lb → 61,235 kg → 135 lb est stable.
 */
import { formatNumber } from './format';
import { getUnitPreferences, kgToLb, lbToKg, type UnitPreferences } from './units';

const NBSP = ' ';

/** Pas d'arrondi de l'affichage en livres. */
export const LB_DISPLAY_STEP = 0.5;

export const isImperial = (u: UnitPreferences = getUnitPreferences()): boolean => u.system === 'imperial';

/** Symbole de l'unité des charges (« kg » ou « lb »). */
export const weightUnit = (u: UnitPreferences = getUnitPreferences()): 'kg' | 'lb' => (isImperial(u) ? 'lb' : 'kg');

/** kg → valeur affichée (kg au gramme près, lb arrondies au 0,5 lb). */
export function weightValue(kg: number, u: UnitPreferences = getUnitPreferences()): number {
  if (!isImperial(u)) return Math.round(kg * 1000) / 1000;
  const r = Math.round(kgToLb(kg) / LB_DISPLAY_STEP) * LB_DISPLAY_STEP;
  return Object.is(r, -0) ? 0 : r;
}

/** « 62,5 » ou « 137,5 » (valeur seule, gros chiffres). */
export function weightNum(kg: number, u: UnitPreferences = getUnitPreferences()): string {
  return formatNumber(weightValue(kg, u), isImperial(u) ? 1 : 3);
}

/** « 62,5 kg » ou « 137,5 lb » (espace insécable). */
export function weightText(kg: number, u: UnitPreferences = getUnitPreferences()): string {
  return `${weightNum(kg, u)}${NBSP}${weightUnit(u)}`;
}

/** Écart signé : « +2,5 kg », « −5,5 lb ». */
export function weightDelta(kg: number, u: UnitPreferences = getUnitPreferences()): string {
  const sign = kg > 0 ? '+' : kg < 0 ? '−' : '';
  return `${sign}${weightText(Math.abs(kg), u)}`;
}

/** Volume (charge × répétitions) arrondi à l'unité : « 12 340 kg » / « 27 205 lb ». */
export function volumeText(kg: number, u: UnitPreferences = getUnitPreferences()): string {
  const v = isImperial(u) ? kgToLb(kg) : kg;
  return `${formatNumber(v, 0)}${NBSP}${weightUnit(u)}`;
}

/** Décimales de saisie d'une charge (kg : 2 ; lb : 1). */
export const weightInputDecimals = (u: UnitPreferences = getUnitPreferences()): number => (isImperial(u) ? 1 : 2);

/** kg → valeur du champ de saisie (même arrondi que l'affichage : lb au 0,5 près). */
export function toWeightInput(kg: number | null, u: UnitPreferences = getUnitPreferences()): number | null {
  if (kg === null) return null;
  return isImperial(u) ? weightValue(kg, u) : kg;
}

/** Valeur saisie → kg (stockage, 3 décimales). */
export function fromWeightInput(v: number | null, u: UnitPreferences = getUnitPreferences()): number | null {
  if (v === null) return null;
  if (!isImperial(u)) return v;
  return Math.round(lbToKg(v) * 1000) / 1000;
}
