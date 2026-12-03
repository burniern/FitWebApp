/**
 * Aides nutritionnelles côté interface (journal, ajout d'aliments). Calculs purs et testés.
 * Les valeurs « pour 100 g » suivent les limites du serveur (kcal ≤ 1000, macros ≤ 100 g).
 */
import type { EntryOrigin, Food, FoodSource, Macros, Meal, MealKey, Micros } from '@shared/types';
import { MEALS } from '@shared/types';
import { scaleMacros, sumMacros, type MacrosWithMicros } from '@shared/nutrition';
import i18n from '../i18n';
import { formatQuantity } from './format';
import { isMealKey as isUserMealKey, mealDestinationLabel, mealLabel as mealLabelFromPrefs } from './meals';
import { getPreferences } from './preferences';
import { getUnitPreferences, ozToG, type UnitPreferences } from './units';

export const MAX_QUANTITY_G = 5000;
export const MAX_KCAL_PER100 = 1000;
export const MAX_NUTRIENT_PER100 = 100;

const MEAL_KEYS = new Set<string>(MEALS.map((m) => m.key));

export function isMeal(v: unknown): v is Meal {
  return typeof v === 'string' && MEAL_KEYS.has(v);
}

/** Repas standard ou prise supplémentaire présente dans les préférences de l'utilisateur. */
export function isMealKey(v: unknown): v is MealKey {
  return isUserMealKey(v);
}

/** Nom du repas selon les préférences (personnalisé, sinon langue + pays : voir `lib/meals.ts`). */
export function mealLabel(meal: MealKey): string {
  return mealLabelFromPrefs(meal);
}

/** « au petit-déjeuner », « au dîner » (midi, CH), « au souper » (soir, CH), « aux collations ». */
export function toMealLabel(meal: MealKey): string {
  return mealDestinationLabel(meal);
}

/** Minutes écoulées depuis minuit dans le fuseau donné (celui de l'appareil si absent ou inconnu). */
function minutesOfDay(now: Date, timeZone: string | null): number {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
      const h = Number(parts.find((p) => p.type === 'hour')?.value);
      const m = Number(parts.find((p) => p.type === 'minute')?.value);
      if (Number.isFinite(h) && Number.isFinite(m)) return h * 60 + m;
    } catch {
      /* fuseau inconnu : heure de l'appareil */
    }
  }
  return now.getHours() * 60 + now.getMinutes();
}

/**
 * Repas proposé selon l'heure (fuseau de l'utilisateur) : < 10 h 30 petit-déjeuner, < 14 h 30 dîner (midi),
 * < 17 h 30 collation, sinon souper (soir). `timeZone: null` : heure de l'appareil.
 */
export function mealForTime(now: Date = new Date(), timeZone: string | null = getPreferences().timezone): Meal {
  const minutes = minutesOfDay(now, timeZone);
  if (minutes < 10 * 60 + 30) return 'breakfast';
  if (minutes < 14 * 60 + 30) return 'lunch';
  if (minutes < 17 * 60 + 30) return 'snack';
  return 'dinner';
}

/** Badge de provenance d'un aliment (« Suisse », « OFF », « Perso », « Recette », « IA »). */
export function sourceLabel(source: FoodSource): string {
  return i18n.t(`journal:food.sources.${source}`);
}

/** Origine d'une entrée créée à partir d'un aliment selon la façon dont il a été trouvé. */
export function originForFood(food: Pick<Food, 'source'>, via: 'search' | 'barcode' | 'favorite'): EntryOrigin {
  if (food.source === 'recipe') return 'recipe';
  return via;
}

/**
 * Raccourcis de quantité : portion (si connue, `serving` = libellé) puis 50/100/150/200 g, ou 1/2/4/8 oz en
 * impérial (converties en grammes), sans doublon.
 */
export function quantityShortcuts(
  food: Pick<Food, 'serving_g' | 'serving_label' | 'source'>,
  units: UnitPreferences = getUnitPreferences(),
): Array<{ serving: string | null; grams: number }> {
  const out: Array<{ serving: string | null; grams: number }> = [];
  if (food.serving_g && food.serving_g > 0) {
    const one = i18n.t('journal:food.serving');
    const serving = food.source === 'recipe' ? one : food.serving_label?.trim() || one;
    out.push({ serving, grams: food.serving_g });
  }
  const amounts = units.system === 'imperial' ? [1, 2, 4, 8].map(ozToG) : [50, 100, 150, 200];
  for (const g of amounts) {
    if (!out.some((s) => Math.abs(s.grams - g) < 0.01)) out.push({ serving: null, grams: g });
  }
  return out;
}

/** Nutriments pour 100 g d'un aliment (sans les champs d'identité). */
export function foodPer100(food: Food): Macros & { micros: Micros } {
  return {
    kcal: food.kcal,
    protein_g: food.protein_g,
    carbs_g: food.carbs_g,
    fat_g: food.fat_g,
    fiber_g: food.fiber_g,
    sugars_g: food.sugars_g,
    sat_fat_g: food.sat_fat_g,
    salt_g: food.salt_g,
    micros: food.micros ?? {},
  };
}

/** Aperçu pour une quantité ; null si la quantité est invalide. */
export function previewFor(per100: Macros & { micros?: Micros }, quantityG: number | null): MacrosWithMicros | null {
  if (!isValidQuantity(quantityG)) return null;
  return scaleMacros(per100, quantityG);
}

export function isValidQuantity(q: number | null | undefined): q is number {
  return typeof q === 'number' && Number.isFinite(q) && q > 0 && q <= MAX_QUANTITY_G;
}

export function quantityError(q: number | null): string | null {
  if (q === null) return i18n.t('journal:errors.quantity');
  if (!Number.isFinite(q) || q <= 0) return i18n.t('journal:errors.quantityPositive');
  if (q > MAX_QUANTITY_G) return i18n.t('journal:errors.quantityMax', { max: formatQuantity('mass', MAX_QUANTITY_G, 0) });
  return null;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface NutrientValues {
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
}

export type ManualBasis = 'portion' | 'per100';

/**
 * Convertit une saisie manuelle (pour la quantité saisie ou pour 100 g) en valeurs pour 100 g.
 * kcal obligatoire ; protéines/glucides/lipides vides = 0 ; facultatifs vides = null.
 */
export function manualPer100(
  values: NutrientValues,
  quantityG: number,
  basis: ManualBasis,
): { per100: Macros; error: string | null } {
  const f = basis === 'per100' ? 1 : 100 / quantityG;
  const req = (v: number | null) => r2((v ?? 0) * f);
  const opt = (v: number | null) => (v === null ? null : r2(v * f));
  const per100: Macros = {
    kcal: req(values.kcal),
    protein_g: req(values.protein_g),
    carbs_g: req(values.carbs_g),
    fat_g: req(values.fat_g),
    fiber_g: opt(values.fiber_g),
    sugars_g: opt(values.sugars_g),
    sat_fat_g: opt(values.sat_fat_g),
    salt_g: opt(values.salt_g),
  };
  return { per100, error: per100Error(per100) };
}

/** Vérifie la cohérence de valeurs pour 100 g (mêmes limites que le serveur). */
export function per100Error(p: Macros): string | null {
  const all = [p.kcal, p.protein_g, p.carbs_g, p.fat_g, p.fiber_g, p.sugars_g, p.sat_fat_g, p.salt_g];
  if (all.some((v) => v !== null && (!Number.isFinite(v) || v < 0))) return i18n.t('journal:errors.negative');
  if (p.kcal > MAX_KCAL_PER100) return i18n.t('journal:errors.kcalMax', { max: formatQuantity('energy', MAX_KCAL_PER100, 0) });
  const grams = [p.protein_g, p.carbs_g, p.fat_g, p.fiber_g, p.sugars_g, p.sat_fat_g, p.salt_g];
  if (grams.some((v) => v !== null && v > MAX_NUTRIENT_PER100)) {
    return i18n.t('journal:errors.nutrientMax');
  }
  return null;
}

/**
 * Ajout rapide de calories : le serveur exige des valeurs pour 100 g (kcal ≤ 1000).
 * On choisit une quantité fictive (100 g, ou plus si nécessaire) qui donne exactement `kcal`.
 */
export function quickAddEntry(kcal: number): { quantity_g: number; per100: Macros } {
  const quantity = kcal <= MAX_KCAL_PER100 ? 100 : Math.ceil(kcal / 10);
  return {
    quantity_g: quantity,
    per100: {
      kcal: r2((kcal * 100) / quantity),
      protein_g: 0,
      carbs_g: 0,
      fat_g: 0,
      fiber_g: null,
      sugars_g: null,
      sat_fat_g: null,
      salt_g: null,
    },
  };
}

/** Totaux d'une liste d'éléments (valeurs pour 100 g × quantité). Les quantités invalides comptent pour 0. */
export function itemsTotals(items: ReadonlyArray<{ quantity_g: number | null; per100: Macros & { micros?: Micros } }>) {
  return sumMacros(items.map((it) => scaleMacros(it.per100, isValidQuantity(it.quantity_g) ? it.quantity_g : 0)));
}

/** Pourcentage borné 0–100 (barres de progression). */
export function pct(value: number, target: number | null | undefined): number {
  if (!target || target <= 0) return 0;
  return Math.max(0, Math.min(100, (value / target) * 100));
}
