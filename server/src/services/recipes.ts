/**
 * « Mes recettes » : calcul nutritionnel et aliment 'recipe' associé (partagé par les routes recettes et le batch
 * cooking, qui y copie les recettes retenues).
 */
import type { Macros, MealItem } from '../../../shared/types';
import { run, type Db } from '../db/index';
import { itemsTotals, macrosOnly } from './diary';
import { parseMicros, upsertFoodBySource } from './foods';

const r2 = (n: number): number => Math.round(n * 100) / 100;

export interface RecipeNutrition {
  total_g: number;
  per100: Macros & { micros: Record<string, number> };
  per_serving: Macros & { quantity_g: number };
  serving_g: number;
}

export function scaleTotals(t: ReturnType<typeof itemsTotals>, factor: number) {
  const nn = (v: number | null) => (v === null ? null : r2(v * factor));
  const micros: Record<string, number> = {};
  for (const [k, v] of Object.entries(t.micros)) if (typeof v === 'number') micros[k] = r2(v * factor);
  return {
    kcal: r2(t.kcal * factor),
    protein_g: r2(t.protein_g * factor),
    carbs_g: r2(t.carbs_g * factor),
    fat_g: r2(t.fat_g * factor),
    fiber_g: nn(t.fiber_g),
    sugars_g: nn(t.sugars_g),
    sat_fat_g: nn(t.sat_fat_g),
    salt_g: nn(t.salt_g),
    micros,
  };
}

export function recipeNutrition(items: MealItem[], servings: number): RecipeNutrition {
  const totals = itemsTotals(items);
  const totalG = r2(items.reduce((acc, it) => acc + it.quantity_g, 0));
  const per100 = scaleTotals(totals, totalG > 0 ? 100 / totalG : 0);
  const serving = scaleTotals(totals, 1 / servings);
  const servingG = r2(totalG / servings);
  return { total_g: totalG, per100, per_serving: { ...macrosOnly(serving), quantity_g: servingG }, serving_g: servingG };
}

/** Crée ou met à jour l'aliment 'recipe' associé (recherchable ; 1 portion = serving_g). */
export function syncRecipeFood(
  db: Db,
  userId: number,
  recipeId: number,
  name: string,
  n: RecipeNutrition,
  nowIso: string,
): number {
  return upsertFoodBySource(
    db,
    'recipe',
    String(recipeId),
    {
      barcode: null,
      name,
      brand: null,
      category: 'Recette',
      serving_g: n.serving_g > 0 ? n.serving_g : null,
      serving_label: n.serving_g > 0 ? `1 portion (${Math.round(n.serving_g)} g)` : null,
      ...macrosOnly(n.per100),
      micros: parseMicros(JSON.stringify(n.per100.micros)),
    },
    nowIso,
    userId,
  );
}


/** Crée une recette (et son aliment associé) de l'utilisateur ; à appeler dans une transaction. */
export function insertRecipe(
  db: Db,
  userId: number,
  input: { name: string; servings: number; notes: string | null; items: MealItem[] },
  nowIso: string,
): number {
  const { lastInsertRowid } = run(
    db,
    'INSERT INTO recipes (user_id, name, servings, notes, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    userId,
    input.name,
    input.servings,
    input.notes,
    JSON.stringify(input.items),
    nowIso,
    nowIso,
  );
  const foodId = syncRecipeFood(db, userId, lastInsertRowid, input.name, recipeNutrition(input.items, input.servings), nowIso);
  run(db, 'UPDATE recipes SET food_id = ? WHERE id = ? AND user_id = ?', foodId, lastInsertRowid, userId);
  return lastInsertRowid;
}

export type { Macros };
