import type { Food, Macros, MealItem } from '@shared/types';
import { scaleMacros, sumMacros, type MacrosWithMicros } from '@shared/nutrition';

export interface RecipeTotals {
  total_g: number;
  total: MacrosWithMicros;
  per_serving: MacrosWithMicros & { quantity_g: number };
  per100: MacrosWithMicros;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Totaux d'une recette (même calcul que le serveur) : total, par portion et pour 100 g. */
export function recipeTotals(items: ReadonlyArray<Pick<MealItem, 'quantity_g' | 'per100'>>, servings: number): RecipeTotals {
  const valid = items.filter((it) => Number.isFinite(it.quantity_g) && it.quantity_g > 0);
  const total = sumMacros(valid.map((it) => scaleMacros(it.per100, it.quantity_g)));
  const totalG = r2(valid.reduce((acc, it) => acc + it.quantity_g, 0));
  const s = servings > 0 ? servings : 1;
  // scaleMacros(x, q) = x × q / 100 : on l'utilise comme simple facteur d'échelle.
  const perServing = scaleMacros(total, 100 / s);
  const per100 = scaleMacros(total, totalG > 0 ? (100 * 100) / totalG : 0);
  return { total_g: totalG, total, per_serving: { ...perServing, quantity_g: r2(totalG / s) }, per100 };
}

/** Valeurs pour 100 g d'un aliment, sans les champs d'identification. */
export function per100OfFood(food: Food): Macros & { micros?: Food['micros'] } {
  return {
    kcal: food.kcal,
    protein_g: food.protein_g,
    carbs_g: food.carbs_g,
    fat_g: food.fat_g,
    fiber_g: food.fiber_g,
    sugars_g: food.sugars_g,
    sat_fat_g: food.sat_fat_g,
    salt_g: food.salt_g,
    ...(food.micros && Object.keys(food.micros).length > 0 ? { micros: food.micros } : {}),
  };
}

/** Ingrédient créé depuis un aliment (quantité par défaut : une portion si connue, sinon 100 g). */
export function itemFromFood(food: Food): MealItem {
  const name = food.brand ? `${food.name} (${food.brand})` : food.name;
  return {
    food_id: food.id,
    name: name.slice(0, 200),
    quantity_g: food.serving_g && food.serving_g > 0 ? food.serving_g : 100,
    per100: per100OfFood(food),
  };
}
