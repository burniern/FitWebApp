import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Food, FoodSearchResponse } from '../../../shared/types';
import { all, get, run } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { idParamSchema } from '../services/dates';
import {
  foodInputSchema,
  getFood,
  getFoodRow,
  insertFood,
  rowToFood,
  searchLocalFoods,
  updateFoodData,
  type FoodData,
  type FoodInputParsed,
  type FoodRow,
} from '../services/foods';
import { BARCODE_RE, lookupBarcode, searchOff, type OffDeps } from '../services/openFoodFacts';

const searchQuerySchema = z.object({
  q: z
    .string({ error: 'Texte de recherche obligatoire.' })
    .trim()
    .min(1, 'Texte de recherche obligatoire.')
    .max(100, 'Texte de recherche trop long (100 caractères au maximum).'),
  limit: z.coerce
    .number({ error: 'Limite invalide.' })
    .int('Limite invalide.')
    .min(1, 'Limite : minimum 1.')
    .max(50, 'Limite : maximum 50.')
    .optional()
    .default(30),
});

const barcodeParamSchema = z.object({
  code: z.string().trim().regex(BARCODE_RE, 'Code-barres invalide (8 à 14 chiffres).'),
});

const favoriteSchema = z.object({ favorite: z.boolean({ error: 'Favori : booléen attendu.' }) });

/** Longueur minimale de la requête pour interroger Open Food Facts en ligne. */
export const OFF_MIN_QUERY = 3;

function toFoodData(input: FoodInputParsed): FoodData {
  return {
    barcode: input.barcode,
    name: input.name,
    brand: input.brand,
    category: input.category,
    serving_g: input.serving_g,
    serving_label: input.serving_g ? input.serving_label : null,
    kcal: input.kcal,
    protein_g: input.protein_g,
    carbs_g: input.carbs_g,
    fat_g: input.fat_g,
    fiber_g: input.fiber_g,
    sugars_g: input.sugars_g,
    sat_fat_g: input.sat_fat_g,
    salt_g: input.salt_g,
    micros: input.micros,
  };
}

export async function foodRoutes(app: FastifyInstance): Promise<void> {
  const offDeps = (): OffDeps => ({
    db: app.deps.db,
    fetch: app.deps.fetch,
    userAgent: app.deps.config.offUserAgent,
    baseUrl: app.deps.config.offBaseUrl,
    searchUrl: app.deps.config.offSearchUrl,
    now: app.deps.now,
  });

  const requireFood = (id: number): FoodRow => {
    const row = getFoodRow(app.deps.db, id);
    if (!row) throw notFound('Aliment introuvable.');
    return row;
  };

  app.get('/api/foods/search', async (request): Promise<FoodSearchResponse> => {
    const { q, limit } = searchQuerySchema.parse(request.query ?? {});
    // OFF est lancé d'abord (réseau), la recherche locale (synchrone) s'exécute pendant l'attente.
    const online =
      q.length >= OFF_MIN_QUERY
        ? searchOff(offDeps(), q).then(
            (items) => ({ items, ok: true }),
            (err: unknown) => {
              request.log.warn({ err }, 'Recherche Open Food Facts indisponible');
              return { items: [] as Food[], ok: false };
            },
          )
        : Promise.resolve({ items: [] as Food[], ok: true });
    const local = searchLocalFoods(app.deps.db, q, limit);
    const remote = await online;

    const seenIds = new Set(local.map((f) => f.id));
    const seenBarcodes = new Set(local.map((f) => f.barcode).filter((b): b is string => b !== null));
    const items = [...local];
    for (const f of remote.items) {
      if (seenIds.has(f.id) || (f.barcode && seenBarcodes.has(f.barcode))) continue;
      seenIds.add(f.id);
      if (f.barcode) seenBarcodes.add(f.barcode);
      items.push(f);
    }
    return { items, offline: !remote.ok };
  });

  app.get('/api/foods/recent', async (): Promise<Food[]> =>
    all<FoodRow>(
      app.deps.db,
      'SELECT * FROM foods WHERE last_used_at IS NOT NULL ORDER BY last_used_at DESC, id DESC LIMIT 20',
    ).map(rowToFood),
  );

  app.get('/api/foods/favorites', async (): Promise<Food[]> =>
    all<FoodRow>(app.deps.db, 'SELECT * FROM foods WHERE favorite = 1 ORDER BY name COLLATE NOCASE, id').map(rowToFood),
  );

  app.get('/api/foods/barcode/:code', async (request): Promise<Food> => {
    const { code } = barcodeParamSchema.parse(request.params);
    // Un aliment personnel portant ce code-barres est prioritaire (saisi par l'utilisateur).
    const own = get<FoodRow>(
      app.deps.db,
      "SELECT * FROM foods WHERE barcode = ? AND source = 'custom' ORDER BY updated_at DESC LIMIT 1",
      code,
    );
    if (own) return rowToFood(own);
    return lookupBarcode(offDeps(), code);
  });

  app.get('/api/foods/:id', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    return rowToFood(requireFood(id));
  });

  app.post('/api/foods', async (request, reply): Promise<Food> => {
    const input = foodInputSchema.parse(request.body ?? {});
    const id = insertFood(app.deps.db, 'custom', toFoodData(input), input.favorite ?? false, app.deps.now().toISOString());
    return reply.status(201).send(getFood(app.deps.db, id));
  });

  app.put('/api/foods/:id', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    const row = requireFood(id);
    if (row.source === 'swiss') {
      throw badRequest('Les aliments de la base suisse ne sont pas modifiables. Créez plutôt un aliment personnel.');
    }
    if (row.source === 'recipe') throw badRequest('Cet aliment est une recette : modifiez la recette elle-même.');
    const input = foodInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    updateFoodData(db, id, toFoodData(input), app.deps.now().toISOString(), row.source === 'off');
    if (input.favorite !== undefined) run(db, 'UPDATE foods SET favorite = ? WHERE id = ?', input.favorite ? 1 : 0, id);
    return getFood(db, id)!;
  });

  app.delete('/api/foods/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const row = requireFood(id);
    if (row.source !== 'custom') {
      throw new AppError(400, 'VALIDATION', 'Seuls les aliments personnels peuvent être supprimés.');
    }
    // Les entrées du journal conservent leur instantané (food_id → NULL via la clé étrangère).
    run(app.deps.db, 'DELETE FROM foods WHERE id = ?', id);
    return reply.status(204).send();
  });

  app.post('/api/foods/:id/favorite', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    requireFood(id);
    const { favorite } = favoriteSchema.parse(request.body ?? {});
    run(app.deps.db, 'UPDATE foods SET favorite = ? WHERE id = ?', favorite ? 1 : 0, id);
    return getFood(app.deps.db, id)!;
  });
}
