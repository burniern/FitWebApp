/**
 * Analyse déterministe d'une recette extraite : ingrédients (quantité, poids, aliment, rayon), nutrition pour 100 g
 * (poids cru), couverture, appareils requis (d'après les étapes), régimes compatibles, conservation, groupe de repas.
 */
import type { Aisle, Appliance, BatchIngredient, DietTag, Macros } from '../../../shared/types';
import type { Db } from '../db/index';
import { applianceKeywords, batchVocabulary, containsTerm, recipeRules, type MealGroup } from './batchData';
import { foldText } from './htmlText';
import { matchIngredient } from './ingredientMatcher';
import { parseIngredient } from './ingredientParser';
import type { ExtractedRecipe } from './recipeJsonLd';

export const DIET_TAGS: readonly DietTag[] = ['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'pork_free'];

/** Ingrédient stocké : contrat + nom nettoyé et nature de la quantité (agrégation des courses). */
export interface StoredIngredient extends BatchIngredient {
  name: string;
  kind: 'mass' | 'volume' | 'count' | null;
  negligible: boolean;
  /** Ustensile publié parmi les ingrédients (exclu des courses). */
  equipment?: boolean;
  /** Nutriments pour 100 g de l'aliment relié (null si non relié). */
  per100: Macros | null;
}

export interface AnalyzedRecipe {
  ingredients: StoredIngredient[];
  appliances: Appliance[];
  diet_flags: DietTag[];
  per100: Macros;
  /** Poids cru connu de la recette d'origine (g). */
  total_g: number;
  coverage: number;
  storable: boolean;
  /** Raison de non-conservation (texte français) si `storable` est faux. */
  storable_reason: string | null;
  group: MealGroup;
  /** Ingrédient principal (le plus lourd relié, hors liquides), pour la variété. */
  main_ingredient: string | null;
}

const ZERO: Macros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Appareils requis d'après les étapes et le titre (micro-ondes retiré avant la recherche de « four »). */
export function detectAppliances(title: string, steps: string[]): Appliance[] {
  const text = foldText(`${title} . ${steps.join(' . ')}`);
  const withoutMicrowave = text.replace(/(four (a )?)?micro-?ondes?/g, ' ');
  const found: Appliance[] = [];
  for (const [appliance, patterns] of applianceKeywords()) {
    const haystack = appliance === 'oven' ? withoutMicrowave : text;
    if (patterns.some((re) => re.test(haystack))) found.push(appliance);
  }
  // Un robot cuiseur (Thermomix, Cookeo) remplace les plaques dans ses propres étapes.
  if (found.includes('food_processor') && found.includes('hob') && !/\b(poele|casserole|sauteuse|faitout)\b/.test(text)) {
    found.splice(found.indexOf('hob'), 1);
  }
  return found;
}

/** Régimes compatibles d'après les ingrédients (mots interdits, sauf exceptions). */
export function dietFlags(ingredientNames: string[]): DietTag[] {
  const rules = recipeRules();
  const folded = ingredientNames.map(foldText);
  return DIET_TAGS.filter((tag) => {
    const rule = rules.diet[tag];
    return !folded.some((name) => {
      if (rule.except.some((e) => containsTerm(name, e))) return false;
      return rule.forbidden.some((w) => containsTerm(name, w));
    });
  });
}

/** Le plat se conserve-t-il (pas de friture, pas de plat « minute ») ? */
export function storability(title: string, steps: string[]): { storable: boolean; reason: string | null } {
  const rules = recipeRules();
  const t = foldText(title);
  const bad = rules.notStorableTitle.find((w) => containsTerm(t, w));
  if (bad) return { storable: false, reason: `plat à servir minute (« ${bad} »)` };
  const s = foldText(steps.join(' . '));
  if (rules.notStorableSteps.some((re) => re.test(s))) return { storable: false, reason: 'friture ou service immédiat' };
  return { storable: true, reason: null };
}

/** Groupe de repas d'une recette de la bibliothèque (mots du titre). */
export function mealGroupOf(title: string): MealGroup {
  const rules = recipeRules();
  const t = foldText(title);
  if (rules.breakfastTitle.some((w) => containsTerm(t, w))) return 'breakfast';
  if (rules.snackTitle.some((w) => containsTerm(t, w))) return 'snack';
  return 'main';
}

/** Mot-clé « batch » du titre (plats qui se conservent) : bonus de score. */
export function isBatchFriendly(title: string): boolean {
  const t = foldText(title);
  return batchVocabulary().batchKeywords.some((k) => t.includes(k));
}

/** Analyse complète (correspondances via la base suisse de `db`). */
export function analyzeRecipe(db: Db, r: ExtractedRecipe): AnalyzedRecipe {
  const ingredients: StoredIngredient[] = r.ingredients.map((line) => {
    const p = parseIngredient(line);
    const m = matchIngredient(db, p);
    return {
      original: line,
      quantity: p.quantity,
      unit: p.unit,
      grams: p.grams,
      grams_estimated: p.grams_estimated,
      food_id: m.food?.food_id ?? null,
      food_name: m.food?.food_name ?? null,
      aisle: m.aisle,
      name: p.name,
      kind: p.kind,
      negligible: m.negligible,
      equipment: p.equipment,
      per100: m.food?.per100 ?? null,
    };
  });
  // Nutrition : somme des ingrédients reliés et pesés, rapportée à leur poids (poids cru).
  const sum = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: 0, sugars_g: 0, sat_fat_g: 0, salt_g: 0 };
  const known = { fiber_g: 0, sugars_g: 0, sat_fat_g: 0, salt_g: 0 };
  let matchedG = 0;
  let totalG = 0;
  let relevant = 0;
  let covered = 0;
  for (const ing of ingredients) {
    if (ing.grams !== null) totalG += ing.grams;
    if (ing.negligible) continue;
    relevant++;
    if (ing.grams === null || !ing.per100) continue;
    covered++;
    matchedG += ing.grams;
    const f = ing.grams / 100;
    sum.kcal += ing.per100.kcal * f;
    sum.protein_g += ing.per100.protein_g * f;
    sum.carbs_g += ing.per100.carbs_g * f;
    sum.fat_g += ing.per100.fat_g * f;
    for (const k of ['fiber_g', 'sugars_g', 'sat_fat_g', 'salt_g'] as const) {
      const v = ing.per100[k];
      if (v !== null) {
        sum[k] += v * f;
        known[k] += ing.grams;
      }
    }
  }
  const per100: Macros =
    matchedG > 0
      ? {
          kcal: r1((sum.kcal / matchedG) * 100),
          protein_g: r2((sum.protein_g / matchedG) * 100),
          carbs_g: r2((sum.carbs_g / matchedG) * 100),
          fat_g: r2((sum.fat_g / matchedG) * 100),
          fiber_g: known.fiber_g > 0 ? r2((sum.fiber_g / matchedG) * 100) : null,
          sugars_g: known.sugars_g > 0 ? r2((sum.sugars_g / matchedG) * 100) : null,
          sat_fat_g: known.sat_fat_g > 0 ? r2((sum.sat_fat_g / matchedG) * 100) : null,
          salt_g: known.salt_g > 0 ? r2((sum.salt_g / matchedG) * 100) : null,
        }
      : { ...ZERO };
  const main = ingredients
    .filter((i) => i.per100 && i.grams !== null && i.kind !== 'volume' && !i.negligible)
    .sort((a, b) => b.grams! - a.grams!)[0];
  const st = storability(r.title, r.steps);
  return {
    ingredients,
    appliances: detectAppliances(r.title, r.steps),
    diet_flags: dietFlags(ingredients.map((i) => `${i.name} ${i.food_name ?? ''}`.trim())),
    per100,
    total_g: r1(totalG),
    coverage: relevant > 0 ? r2(covered / relevant) : 0,
    storable: st.storable,
    storable_reason: st.reason,
    group: mealGroupOf(r.title),
    main_ingredient: main ? (main.food_name ?? main.name).split(',')[0]!.trim() : null,
  };
}

export type { Aisle };
