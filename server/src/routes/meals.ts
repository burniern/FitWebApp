import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DiaryEntry, Macros, Meal, MealFavorite, MealItem, Recipe } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { notFound } from '../errors';
import { idParamSchema, isoDateSchema } from '../services/dates';
import { insertEntry, itemsTotals, macrosOnly } from '../services/diary';
import { getFoodRow, nameSchema, parseMicros, per100Schema, quantitySchema, upsertFoodBySource } from '../services/foods';
import { mealSchema } from './diary';

const mealItemSchema = z.object({
  food_id: z
    .number({ error: 'Identifiant d’aliment invalide.' })
    .int('Identifiant d’aliment invalide.')
    .positive('Identifiant d’aliment invalide.')
    .nullable()
    .optional()
    .transform((v) => v ?? null),
  name: nameSchema('Nom de l’aliment'),
  quantity_g: quantitySchema,
  per100: per100Schema,
});

const itemsSchema = z
  .array(mealItemSchema, { error: 'Liste d’aliments attendue.' })
  .min(1, 'Ajoutez au moins un aliment.')
  .max(100, '100 aliments au maximum.');

const favoriteInputSchema = z.object({
  name: nameSchema(),
  meal: mealSchema.nullable().optional().transform((v) => v ?? null),
  items: itemsSchema,
});

const recipeInputSchema = z.object({
  name: nameSchema(),
  servings: z
    .number({ error: 'Nombre de portions : nombre attendu.' })
    .refine(Number.isFinite, 'Nombre de portions : nombre attendu.')
    .positive('Le nombre de portions doit être supérieur à 0.')
    .max(100, 'Nombre de portions : maximum 100.'),
  notes: z
    .string({ error: 'Notes : texte attendu.' })
    .trim()
    .max(2000, 'Notes : 2000 caractères au maximum.')
    .nullable()
    .optional()
    .transform((v) => (v ? v : null)),
  items: itemsSchema,
});

const logSchema = z.object({ date: isoDateSchema, meal: mealSchema });

type ParsedItem = z.infer<typeof mealItemSchema>;

const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Les références à des aliments supprimés deviennent null (l'instantané per100 suffit). */
function normalizeItems(db: Db, items: ParsedItem[]): MealItem[] {
  return items.map((it) => ({
    food_id: it.food_id !== null && getFoodRow(db, it.food_id) ? it.food_id : null,
    name: it.name,
    quantity_g: it.quantity_g,
    per100: { ...macrosOnly(it.per100), ...(it.per100.micros ? { micros: it.per100.micros } : {}) },
  }));
}

function parseItems(json: string): MealItem[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as MealItem[]) : [];
  } catch {
    return [];
  }
}

// ───────────── Repas favoris ─────────────

interface FavoriteRow {
  id: number;
  name: string;
  meal: Meal | null;
  items: string;
  created_at: string;
}

function rowToFavorite(r: FavoriteRow): MealFavorite {
  const items = parseItems(r.items);
  return { id: r.id, name: r.name, meal: r.meal, items, totals: macrosOnly(itemsTotals(items)), created_at: r.created_at };
}

// ───────────── Recettes ─────────────

interface RecipeRow {
  id: number;
  name: string;
  servings: number;
  notes: string | null;
  items: string;
  food_id: number | null;
  created_at: string;
  updated_at: string;
}

interface RecipeNutrition {
  total_g: number;
  per100: Macros & { micros: Record<string, number> };
  per_serving: Macros & { quantity_g: number };
  serving_g: number;
}

function scaleTotals(t: ReturnType<typeof itemsTotals>, factor: number) {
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

function recipeNutrition(items: MealItem[], servings: number): RecipeNutrition {
  const totals = itemsTotals(items);
  const totalG = r2(items.reduce((acc, it) => acc + it.quantity_g, 0));
  const per100 = scaleTotals(totals, totalG > 0 ? 100 / totalG : 0);
  const serving = scaleTotals(totals, 1 / servings);
  const servingG = r2(totalG / servings);
  return { total_g: totalG, per100, per_serving: { ...macrosOnly(serving), quantity_g: servingG }, serving_g: servingG };
}

/** Crée ou met à jour l'aliment 'recipe' associé (recherchable ; 1 portion = serving_g). */
function syncRecipeFood(db: Db, recipeId: number, name: string, n: RecipeNutrition, nowIso: string): number {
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
  );
}

function rowToRecipe(r: RecipeRow): Recipe {
  const items = parseItems(r.items);
  const n = recipeNutrition(items, r.servings);
  return {
    id: r.id,
    name: r.name,
    servings: r.servings,
    notes: r.notes,
    items,
    total_g: n.total_g,
    per_serving: n.per_serving,
    per100: macrosOnly(n.per100),
    food_id: r.food_id ?? 0,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export async function mealRoutes(app: FastifyInstance): Promise<void> {
  const nowIso = () => app.deps.now().toISOString();

  const requireFavorite = (id: number): FavoriteRow => {
    const row = get<FavoriteRow>(app.deps.db, 'SELECT * FROM meal_favorites WHERE id = ?', id);
    if (!row) throw notFound('Repas favori introuvable.');
    return row;
  };
  const requireRecipe = (id: number): RecipeRow => {
    const row = get<RecipeRow>(app.deps.db, 'SELECT * FROM recipes WHERE id = ?', id);
    if (!row) throw notFound('Recette introuvable.');
    return row;
  };

  // ── Repas favoris ──

  app.get('/api/meal-favorites', async (): Promise<MealFavorite[]> =>
    all<FavoriteRow>(app.deps.db, 'SELECT * FROM meal_favorites ORDER BY name COLLATE NOCASE, id').map(rowToFavorite),
  );

  app.post('/api/meal-favorites', async (request, reply): Promise<MealFavorite> => {
    const input = favoriteInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const { lastInsertRowid } = run(
      db,
      'INSERT INTO meal_favorites (name, meal, items, created_at) VALUES (?, ?, ?, ?)',
      input.name,
      input.meal,
      JSON.stringify(normalizeItems(db, input.items)),
      nowIso(),
    );
    return reply.status(201).send(rowToFavorite(requireFavorite(lastInsertRowid)));
  });

  app.put('/api/meal-favorites/:id', async (request): Promise<MealFavorite> => {
    const { id } = idParamSchema.parse(request.params);
    requireFavorite(id);
    const input = favoriteInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    run(
      db,
      'UPDATE meal_favorites SET name = ?, meal = ?, items = ? WHERE id = ?',
      input.name,
      input.meal,
      JSON.stringify(normalizeItems(db, input.items)),
      id,
    );
    return rowToFavorite(requireFavorite(id));
  });

  app.delete('/api/meal-favorites/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM meal_favorites WHERE id = ?', id);
    if (changes === 0) throw notFound('Repas favori introuvable.');
    return reply.status(204).send();
  });

  app.post('/api/meal-favorites/:id/log', async (request, reply): Promise<DiaryEntry[]> => {
    const { id } = idParamSchema.parse(request.params);
    const fav = rowToFavorite(requireFavorite(id));
    const { date, meal } = logSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const now = nowIso();
    const entries = transaction(db, () =>
      fav.items.map((it) =>
        insertEntry(
          db,
          {
            date,
            meal,
            food_id: it.food_id !== null && getFoodRow(db, it.food_id) ? it.food_id : null,
            name: it.name,
            quantity_g: it.quantity_g,
            per100: it.per100,
            origin: 'favorite',
          },
          now,
        ),
      ),
    );
    return reply.status(201).send(entries);
  });

  // ── Recettes ──

  app.get('/api/recipes', async (): Promise<Recipe[]> =>
    all<RecipeRow>(app.deps.db, 'SELECT * FROM recipes ORDER BY name COLLATE NOCASE, id').map(rowToRecipe),
  );

  app.get('/api/recipes/:id', async (request): Promise<Recipe> => {
    const { id } = idParamSchema.parse(request.params);
    return rowToRecipe(requireRecipe(id));
  });

  app.post('/api/recipes', async (request, reply): Promise<Recipe> => {
    const input = recipeInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const now = nowIso();
    const id = transaction(db, () => {
      const items = normalizeItems(db, input.items);
      const { lastInsertRowid } = run(
        db,
        'INSERT INTO recipes (name, servings, notes, items, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        input.name,
        input.servings,
        input.notes,
        JSON.stringify(items),
        now,
        now,
      );
      const foodId = syncRecipeFood(db, lastInsertRowid, input.name, recipeNutrition(items, input.servings), now);
      run(db, 'UPDATE recipes SET food_id = ? WHERE id = ?', foodId, lastInsertRowid);
      return lastInsertRowid;
    });
    return reply.status(201).send(rowToRecipe(requireRecipe(id)));
  });

  app.put('/api/recipes/:id', async (request): Promise<Recipe> => {
    const { id } = idParamSchema.parse(request.params);
    requireRecipe(id);
    const input = recipeInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const now = nowIso();
    transaction(db, () => {
      const items = normalizeItems(db, input.items);
      const foodId = syncRecipeFood(db, id, input.name, recipeNutrition(items, input.servings), now);
      run(
        db,
        'UPDATE recipes SET name = ?, servings = ?, notes = ?, items = ?, food_id = ?, updated_at = ? WHERE id = ?',
        input.name,
        input.servings,
        input.notes,
        JSON.stringify(items),
        foodId,
        now,
        id,
      );
    });
    return rowToRecipe(requireRecipe(id));
  });

  app.delete('/api/recipes/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const row = requireRecipe(id);
    const { db } = app.deps;
    transaction(db, () => {
      run(db, 'DELETE FROM recipes WHERE id = ?', id);
      // Les entrées du journal gardent leur instantané (food_id → NULL via la clé étrangère).
      run(db, "DELETE FROM foods WHERE source = 'recipe' AND (source_id = ? OR id = ?)", String(id), row.food_id ?? -1);
    });
    return reply.status(204).send();
  });
}
