import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { DiaryEntry, Macros, MealFavorite, MealKey, MealItem, Recipe } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema, isoDateSchema } from '../services/dates';
import { insertEntry, itemsTotals, macrosOnly } from '../services/diary';
import { getFoodRow, nameSchema, per100Schema, quantitySchema } from '../services/foods';
import { insertRecipe, recipeNutrition, syncRecipeFood } from '../services/recipes';
import { assertUserMeals, mealSchema } from './diary';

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

/**
 * Les références à des aliments supprimés ou non visibles par l'utilisateur deviennent null (l'instantané
 * per100 suffit) : un repas ne peut jamais pointer vers l'aliment personnel d'un autre utilisateur.
 */
function normalizeItems(db: Db, userId: number, items: ParsedItem[]): MealItem[] {
  return items.map((it) => ({
    food_id: it.food_id !== null && getFoodRow(db, userId, it.food_id) ? it.food_id : null,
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
  user_id: number;
  name: string;
  meal: MealKey | null;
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
  user_id: number;
  name: string;
  servings: number;
  notes: string | null;
  items: string;
  food_id: number | null;
  created_at: string;
  updated_at: string;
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

  const requireFavorite = (userId: number, id: number): FavoriteRow => {
    const row = get<FavoriteRow>(app.deps.db, 'SELECT * FROM meal_favorites WHERE id = ? AND user_id = ?', id, userId);
    if (!row) throw notFound('Repas favori introuvable.');
    return row;
  };
  const requireRecipe = (userId: number, id: number): RecipeRow => {
    const row = get<RecipeRow>(app.deps.db, 'SELECT * FROM recipes WHERE id = ? AND user_id = ?', id, userId);
    if (!row) throw notFound('Recette introuvable.');
    return row;
  };

  // ── Repas favoris ──

  app.get('/api/meal-favorites', async (request): Promise<MealFavorite[]> =>
    all<FavoriteRow>(
      app.deps.db,
      'SELECT * FROM meal_favorites WHERE user_id = ? ORDER BY name COLLATE NOCASE, id',
      userIdOf(request),
    ).map(rowToFavorite),
  );

  app.post('/api/meal-favorites', async (request, reply): Promise<MealFavorite> => {
    const input = favoriteInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    assertUserMeals(db, userId, [input.meal]);
    const { lastInsertRowid } = run(
      db,
      'INSERT INTO meal_favorites (user_id, name, meal, items, created_at) VALUES (?, ?, ?, ?, ?)',
      userId,
      input.name,
      input.meal,
      JSON.stringify(normalizeItems(db, userId, input.items)),
      nowIso(),
    );
    return reply.status(201).send(rowToFavorite(requireFavorite(userId, lastInsertRowid)));
  });

  app.put('/api/meal-favorites/:id', async (request): Promise<MealFavorite> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const existing = requireFavorite(userId, id);
    const input = favoriteInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    // Repas inchangé (même une prise retirée des préférences depuis) : le favori reste modifiable.
    if (input.meal !== existing.meal) assertUserMeals(db, userId, [input.meal]);
    run(
      db,
      'UPDATE meal_favorites SET name = ?, meal = ?, items = ? WHERE id = ? AND user_id = ?',
      input.name,
      input.meal,
      JSON.stringify(normalizeItems(db, userId, input.items)),
      id,
      userId,
    );
    return rowToFavorite(requireFavorite(userId, id));
  });

  app.delete('/api/meal-favorites/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM meal_favorites WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Repas favori introuvable.');
    return reply.status(204).send();
  });

  app.post('/api/meal-favorites/:id/log', async (request, reply): Promise<DiaryEntry[]> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const fav = rowToFavorite(requireFavorite(userId, id));
    const { date, meal } = logSchema.parse(request.body ?? {});
    const { db } = app.deps;
    assertUserMeals(db, userId, [meal]);
    const now = nowIso();
    const entries = transaction(db, () =>
      fav.items.map((it) =>
        insertEntry(
          db,
          userId,
          {
            date,
            meal,
            food_id: it.food_id !== null && getFoodRow(db, userId, it.food_id) ? it.food_id : null,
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

  app.get('/api/recipes', async (request): Promise<Recipe[]> =>
    all<RecipeRow>(
      app.deps.db,
      'SELECT * FROM recipes WHERE user_id = ? ORDER BY name COLLATE NOCASE, id',
      userIdOf(request),
    ).map(rowToRecipe),
  );

  app.get('/api/recipes/:id', async (request): Promise<Recipe> => {
    const { id } = idParamSchema.parse(request.params);
    return rowToRecipe(requireRecipe(userIdOf(request), id));
  });

  app.post('/api/recipes', async (request, reply): Promise<Recipe> => {
    const input = recipeInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    const now = nowIso();
    const id = transaction(db, () =>
      insertRecipe(db, userId, { ...input, items: normalizeItems(db, userId, input.items) }, now),
    );
    return reply.status(201).send(rowToRecipe(requireRecipe(userId, id)));
  });

  app.put('/api/recipes/:id', async (request): Promise<Recipe> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireRecipe(userId, id);
    const input = recipeInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const now = nowIso();
    transaction(db, () => {
      const items = normalizeItems(db, userId, input.items);
      const foodId = syncRecipeFood(db, userId, id, input.name, recipeNutrition(items, input.servings), now);
      run(
        db,
        `UPDATE recipes SET name = ?, servings = ?, notes = ?, items = ?, food_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        input.name,
        input.servings,
        input.notes,
        JSON.stringify(items),
        foodId,
        now,
        id,
        userId,
      );
    });
    return rowToRecipe(requireRecipe(userId, id));
  });

  app.delete('/api/recipes/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const row = requireRecipe(userId, id);
    const { db } = app.deps;
    transaction(db, () => {
      run(db, 'DELETE FROM recipes WHERE id = ? AND user_id = ?', id, userId);
      // Les entrées du journal gardent leur instantané (food_id → NULL via la clé étrangère).
      run(
        db,
        "DELETE FROM foods WHERE source = 'recipe' AND user_id = ? AND (source_id = ? OR id = ?)",
        userId,
        String(id),
        row.food_id ?? -1,
      );
    });
    return reply.status(204).send();
  });
}
