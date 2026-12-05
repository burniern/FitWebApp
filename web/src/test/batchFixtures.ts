import type { BatchMealSlot, BatchPlan, BatchPlanSummary, BatchRecipe, KitchenSettings, Macros, ShoppingItem } from '@shared/types';
import { AISLES } from '@shared/types';

export const M = (kcal: number, protein_g: number): Macros => ({
  kcal,
  protein_g,
  carbs_g: 40,
  fat_g: 12,
  fiber_g: null,
  sugars_g: null,
  sat_fat_g: null,
  salt_g: null,
});

export const KITCHEN: KitchenSettings = {
  appliances: ['oven', 'hob', 'microwave'],
  aisle_order: AISLES.map((a) => a.key),
};

export function recipe(over: Partial<BatchRecipe> = {}): BatchRecipe {
  return {
    id: 11,
    title: 'Curry de lentilles corail',
    source_url: 'https://www.marmiton.org/recettes/recette_curry-de-lentilles_1.aspx',
    source_site: 'marmiton.org',
    image_url: 'https://assets.afcdn.com/recipe/20200101/curry_w600.jpg',
    servings_original: 4,
    prep_minutes: 15,
    cook_minutes: 30,
    total_minutes: 45,
    ingredients: [
      {
        original: '300 g de lentilles corail',
        quantity: 300,
        unit: 'g',
        grams: 300,
        grams_estimated: false,
        food_id: 501,
        food_name: 'Lentilles corail, sèches',
        aisle: 'epicerie',
      },
      {
        original: '2 oignons émincés',
        quantity: 2,
        unit: 'pièce',
        grams: 240,
        grams_estimated: true,
        food_id: 502,
        food_name: 'Oignon, cru',
        aisle: 'fruits_legumes',
      },
      {
        original: '1 pincée de garam massala',
        quantity: 1,
        unit: null,
        grams: null,
        grams_estimated: false,
        food_id: null,
        food_name: null,
        aisle: 'epices_condiments',
      },
    ],
    steps: ['Faire revenir les oignons.', 'Ajouter les lentilles et cuire 20 min.'],
    appliances: ['hob'],
    diet_flags: ['vegetarian', 'vegan'],
    per100: M(120, 7),
    site_nutrition_kcal_per_serving: null,
    nutrition_coverage: 0.92,
    recipe_id: null,
    ...over,
  };
}

export function slot(over: Partial<BatchMealSlot> = {}): BatchMealSlot {
  return {
    id: 5,
    date: '2026-12-07',
    meal: 'lunch',
    batch_recipe_id: 11,
    recipe_title: 'Curry de lentilles corail',
    image_url: null,
    portion_g: 420,
    nutrition: M(504, 29),
    status: 'planned',
    logged_entry_id: null,
    ...over,
  };
}

export function shopping(over: Partial<ShoppingItem> = {}): ShoppingItem {
  return { key: 'riz', label: 'Riz basmati', quantity: 300, unit: 'g', aisle: 'epicerie', checked: false, from_recipes: [11], ...over };
}

export function summary(over: Partial<BatchPlanSummary> = {}): BatchPlanSummary {
  return {
    id: 7,
    status: 'done',
    progress: 100,
    message: null,
    request: {
      start_date: '2026-12-07',
      days: 2,
      meals: ['lunch', 'dinner'],
      recipe_count: 2,
      same_dish_lunch_dinner: true,
      max_session_minutes: 150,
      max_recipe_minutes: 90,
      diet: [],
      exclusions: [],
      wishes: [],
      extra_people: 0,
      appliances: ['oven', 'hob'],
      use_library: true,
    },
    created_at: '2026-12-02T08:00:00Z',
    recipe_titles: ['Curry de lentilles corail', 'Gratin de courge'],
    ...over,
  };
}

export function plan(over: Partial<BatchPlan> = {}): BatchPlan {
  const gratin = recipe({
    id: 12,
    title: 'Gratin de courge',
    source_url: 'https://fooby.ch/fr/recettes/gratin',
    source_site: 'fooby.ch',
    image_url: null,
    appliances: ['oven'],
    steps: ['Préchauffer le four à 200 °C.'],
  });
  return {
    ...summary(),
    recipes: [recipe(), gratin],
    slots: [
      slot({ id: 1, date: '2026-12-07', meal: 'lunch', batch_recipe_id: 11 }),
      slot({ id: 2, date: '2026-12-07', meal: 'dinner', batch_recipe_id: 12, status: 'logged', logged_entry_id: 99 }),
      slot({ id: 3, date: '2026-12-08', meal: 'lunch', batch_recipe_id: 12, status: 'skipped' }),
      slot({ id: 4, date: '2026-12-08', meal: 'dinner', batch_recipe_id: 11 }),
    ],
    shopping: [
      shopping({ key: 'oignon', label: 'Oignons', quantity: 2, unit: 'pièce', aisle: 'fruits_legumes' }),
      shopping({ key: 'courge', label: 'Courge butternut', quantity: 1200, unit: 'g', aisle: 'fruits_legumes' }),
      shopping({ key: 'lentilles', label: 'Lentilles corail', quantity: 300, unit: 'g', aisle: 'epicerie' }),
      shopping({ key: 'creme', label: 'Crème entière', quantity: 250, unit: 'ml', aisle: 'cremerie_oeufs', checked: true }),
    ],
    session_steps: [
      { recipe_id: 12, text: 'Préchauffer le four à 200 °C.' },
      { recipe_id: 11, text: 'Faire revenir les oignons.' },
      { recipe_id: 12, text: 'Enfourner le gratin 45 min.' },
    ],
    targets_per_meal: { lunch: { kcal: 774, protein_g: 53 }, dinner: { kcal: 663, protein_g: 45 } },
    warnings: ['Une seule recette trouvée pour le souper : elle est répétée.'],
    warning_codes: (over.warnings ?? ['Une seule recette trouvée pour le souper : elle est répétée.']).map((text) => ({
      key: 'text' as const,
      params: {},
      text,
    })),
    sources_used: [
      { site: 'marmiton.org', ok: true, message: null },
      { site: 'bettybossi.ch', ok: false, message: 'Recherche indisponible (import par lien uniquement).' },
    ],
    ...over,
  };
}
