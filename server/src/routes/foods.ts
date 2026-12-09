import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppLocale, Food, FoodSearchResponse } from '../../../shared/types';
import { all, get, run, transaction } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema } from '../services/dates';
import {
  FOOD_SELECT,
  VISIBLE,
  foodInputSchema,
  getFood,
  getFoodRow,
  insertFood,
  listDishes,
  rowToFood,
  searchLocalFoods,
  setFoodFavorite,
  updateFoodData,
  withUserFavorites,
  type FoodData,
  type FoodInputParsed,
  type FoodRow,
} from '../services/foods';
import { userLocale } from '../services/preferences';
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

/** Plats composés (« Restaurant / plats ») : recherche locale seulement (Ciqual, base suisse), texte facultatif. */
const dishesQuerySchema = z.object({
  q: z
    .string({ error: 'Texte de recherche invalide.' })
    .trim()
    .max(100, 'Texte de recherche trop long (100 caractères au maximum).')
    .optional()
    .default(''),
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
  const offDeps = (lang: AppLocale): OffDeps => ({
    lang,
    db: app.deps.db,
    fetch: app.deps.fetch,
    userAgent: app.deps.config.offUserAgent,
    baseUrl: app.deps.config.offBaseUrl,
    searchUrl: app.deps.config.offSearchUrl,
    now: app.deps.now,
  });

  /** Aliment visible par l'utilisateur (catalogue ou à lui) ; 404 sinon (aliment d'autrui compris). */
  const requireFood = (userId: number, id: number): FoodRow => {
    const row = getFoodRow(app.deps.db, userId, id);
    if (!row) throw notFound('Aliment introuvable.');
    return row;
  };

  app.get('/api/foods/search', async (request): Promise<FoodSearchResponse> => {
    const { q, limit } = searchQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    const lang = userLocale(app.deps.db, userId);
    // OFF est lancé d'abord (réseau), la recherche locale (synchrone) s'exécute pendant l'attente.
    const online =
      q.length >= OFF_MIN_QUERY
        ? searchOff(offDeps(lang), q).then(
            (items) => ({ items, ok: true }),
            (err: unknown) => {
              request.log.warn({ err }, 'Recherche Open Food Facts indisponible');
              return { items: [] as Food[], ok: false };
            },
          )
        : Promise.resolve({ items: [] as Food[], ok: true });
    const local = searchLocalFoods(app.deps.db, userId, q, limit, lang);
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
    return { items: withUserFavorites(app.deps.db, userId, items), offline: !remote.ok };
  });

  /** Phase 19 : plats composés (Ciqual, base suisse), sans Open Food Facts ; sans texte, liste alphabétique. */
  app.get('/api/foods/dishes', async (request): Promise<FoodSearchResponse> => {
    const { q, limit } = dishesQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    const lang = userLocale(app.deps.db, userId);
    const items = q
      ? searchLocalFoods(app.deps.db, userId, q, limit, lang, { dishesOnly: true })
      : listDishes(app.deps.db, userId, limit, lang);
    return { items, offline: false };
  });

  app.get('/api/foods/recent', async (request): Promise<Food[]> => {
    const userId = userIdOf(request);
    const lang = userLocale(app.deps.db, userId);
    return all<FoodRow>(
      app.deps.db,
      `${FOOD_SELECT} WHERE s.last_used_at IS NOT NULL AND ${VISIBLE} ORDER BY s.last_used_at DESC, f.id DESC LIMIT 20`,
      userId,
      userId,
    ).map((r) => rowToFood(r, lang));
  });

  app.get('/api/foods/favorites', async (request): Promise<Food[]> => {
    const userId = userIdOf(request);
    const lang = userLocale(app.deps.db, userId);
    // Tri alphabétique sur le nom affiché (langue de l'utilisateur), pas sur le nom de référence.
    const collator = new Intl.Collator(lang, { sensitivity: 'base' });
    return all<FoodRow>(
      app.deps.db,
      `${FOOD_SELECT} WHERE s.favorite = 1 AND ${VISIBLE} ORDER BY f.name COLLATE NOCASE, f.id`,
      userId,
      userId,
    )
      .map((r) => rowToFood(r, lang))
      .sort((a, b) => collator.compare(a.name, b.name) || a.id - b.id);
  });

  app.get('/api/foods/barcode/:code', async (request): Promise<Food> => {
    const { code } = barcodeParamSchema.parse(request.params);
    const userId = userIdOf(request);
    // Un aliment personnel de l'utilisateur portant ce code-barres est prioritaire (saisi ou corrigé par lui).
    const own = get<FoodRow>(
      app.deps.db,
      `${FOOD_SELECT} WHERE f.barcode = ? AND f.source = 'custom' AND f.user_id = ? ORDER BY f.updated_at DESC LIMIT 1`,
      userId,
      code,
      userId,
    );
    if (own) return rowToFood(own, userLocale(app.deps.db, userId));
    const [food] = withUserFavorites(app.deps.db, userId, [await lookupBarcode(offDeps(userLocale(app.deps.db, userId)), code)]);
    return food!;
  });

  app.get('/api/foods/:id', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    return rowToFood(requireFood(userId, id), userLocale(app.deps.db, userId));
  });

  app.post('/api/foods', async (request, reply): Promise<Food> => {
    const input = foodInputSchema.parse(request.body ?? {});
    const userId = userIdOf(request);
    const { db } = app.deps;
    const id = transaction(db, () =>
      insertFood(db, userId, 'custom', toFoodData(input), input.favorite ?? false, app.deps.now().toISOString()),
    );
    return reply.status(201).send(getFood(db, userId, id, userLocale(db, userId)));
  });

  /**
   * Modification d'un aliment. Aliment personnel (custom, ai) : mis à jour. Aliment du catalogue (base suisse,
   * cache Open Food Facts) : jamais modifié — une copie personnelle (source custom) est créée avec les valeurs
   * saisies et renvoyée (nouvel identifiant) ; le favori de l'original lui est transféré.
   */
  app.put('/api/foods/:id', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const row = requireFood(userId, id);
    if (row.source === 'recipe') throw badRequest('Cet aliment est une recette : modifiez la recette elle-même.');
    const input = foodInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const nowIso = app.deps.now().toISOString();
    const targetId = transaction(db, () => {
      if (row.user_id === null) {
        const favorite = input.favorite ?? row.favorite === 1;
        const copyId = insertFood(db, userId, 'custom', toFoodData(input), favorite, nowIso);
        if (row.favorite === 1) setFoodFavorite(db, userId, row.id, false);
        return copyId;
      }
      updateFoodData(db, userId, id, toFoodData(input), nowIso);
      if (input.favorite !== undefined) setFoodFavorite(db, userId, id, input.favorite);
      return id;
    });
    return getFood(db, userId, targetId, userLocale(db, userId))!;
  });

  app.delete('/api/foods/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const row = requireFood(userId, id);
    if (row.source !== 'custom' || row.user_id !== userId) {
      throw new AppError(400, 'VALIDATION', 'Seuls les aliments personnels peuvent être supprimés.');
    }
    // Les entrées du journal conservent leur instantané (food_id → NULL via la clé étrangère).
    run(app.deps.db, 'DELETE FROM foods WHERE id = ? AND user_id = ?', id, userId);
    return reply.status(204).send();
  });

  app.post('/api/foods/:id/favorite', async (request): Promise<Food> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireFood(userId, id);
    const { favorite } = favoriteSchema.parse(request.body ?? {});
    setFoodFavorite(app.deps.db, userId, id, favorite);
    return getFood(app.deps.db, userId, id, userLocale(app.deps.db, userId))!;
  });
}
