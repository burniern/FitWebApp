/**
 * Batch cooking (phase 9, docs/BATCH_COOKING.md) — 100 % gratuit, sans IA.
 * Toutes les requêtes sont filtrées par l'utilisateur de la session ; ressource d'autrui → 404.
 * Phase 10 (lancement public) : recherche automatique désactivée par défaut (BATCH_AUTO_SEARCH), génération à partir
 * de la bibliothèque personnelle (import par lien) ; photos chargées depuis le site d'origine (`image_url` externe,
 * hôtes autorisés dans la CSP) : plus de proxy d'images (`/api/batch/image/:id` supprimée).
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BatchMealSlot, BatchPlan, BatchPlanSummary, BatchRecipe, DiaryEntry, KitchenSettings, ShoppingItem } from '../../../shared/types';
import { AISLES, APPLIANCES } from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { deleteLibraryRecipe, importRecipeByUrl, listLibrary } from '../services/batchLibrary';
import { getKitchen, getPlan, getPlanRow, getSlot, listPlans, saveKitchen, slotPer100, slotsForDate } from '../services/batchService';
import { idParamSchema, isoDateSchema } from '../services/dates';
import { getEntry, insertEntry } from '../services/diary';
import { getFoodRow } from '../services/foods';
import { assertUserMeals, mealSchema } from './diary';

const MEAL_KEYS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const DIET_KEYS = ['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'pork_free'] as const;
const APPLIANCE_KEYS = APPLIANCES.map((a) => a.key) as [KitchenSettings['appliances'][number], ...KitchenSettings['appliances']];
const AISLE_KEYS = AISLES.map((a) => a.key) as [KitchenSettings['aisle_order'][number], ...KitchenSettings['aisle_order']];

const int = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} : nombre entier attendu.` })
    .int(`${label} : nombre entier attendu.`)
    .min(min, `${label} : minimum ${min}.`)
    .max(max, `${label} : maximum ${max}.`);

const shortTexts = (label: string, maxItems: number) =>
  z
    .array(
      z
        .string({ error: `${label} : texte attendu.` })
        .trim()
        .min(1, `${label} : texte vide.`)
        .max(40, `${label} : 40 caractères au maximum.`)
        .refine((s) => !/[<>]/.test(s), `${label} : caractères < et > interdits.`),
      { error: `${label} : liste attendue.` },
    )
    .max(maxItems, `${label} : ${maxItems} au maximum.`)
    .default([]);

const applianceSchema = z.enum(APPLIANCE_KEYS, { error: 'Appareil inconnu.' });

const planRequestSchema = z
  .object({
    start_date: isoDateSchema,
    days: int('Nombre de jours', 1, 7),
    meals: z
      .array(z.enum(MEAL_KEYS, { error: 'Repas invalide (petit-déjeuner, dîner, souper ou collations).' }), {
        error: 'Repas : liste attendue.',
      })
      .min(1, 'Choisissez au moins un repas.')
      .max(4)
      .transform((m) => [...new Set(m)]),
    recipe_count: int('Nombre de recettes', 1, 6),
    same_dish_lunch_dinner: z.boolean({ error: 'Même plat dîner/souper : booléen attendu.' }).default(false),
    max_session_minutes: int('Temps de session', 30, 360).default(180),
    max_recipe_minutes: int('Temps par recette', 15, 240).default(90),
    diet: z
      .array(z.enum(DIET_KEYS, { error: 'Régime inconnu.' }))
      .max(5)
      .default([])
      .transform((d) => [...new Set(d)]),
    exclusions: shortTexts('Exclusions', 20),
    wishes: shortTexts('Envies', 10),
    extra_people: int('Convives', 0, 6).default(0),
    appliances: z
      .array(applianceSchema)
      .max(APPLIANCE_KEYS.length)
      .transform((a) => [...new Set(a)])
      .optional(),
    use_library: z.boolean({ error: 'Bibliothèque : booléen attendu.' }).default(true),
  })
  .strict();

const kitchenSchema = z
  .object({
    appliances: z
      .array(applianceSchema, { error: 'Appareils : liste attendue.' })
      .max(APPLIANCE_KEYS.length)
      .refine((a) => new Set(a).size === a.length, 'Appareils : doublons interdits.'),
    aisle_order: z
      .array(z.enum(AISLE_KEYS, { error: 'Rayon inconnu.' }), { error: 'Ordre des rayons : liste attendue.' })
      .refine(
        (a) => a.length === AISLE_KEYS.length && new Set(a).size === AISLE_KEYS.length,
        'Ordre des rayons : chaque rayon doit apparaître exactement une fois.',
      ),
  })
  .strict();

const importSchema = z
  .object({
    url: z
      .string({ error: 'Adresse de la recette obligatoire.' })
      .trim()
      .min(1, 'Adresse de la recette obligatoire.')
      .max(2048, 'Adresse trop longue.'),
  })
  .strict();

const recipeParamSchema = z.object({
  id: idParamSchema.shape.id,
  recipeId: idParamSchema.shape.id,
});
const shoppingParamSchema = z.object({
  id: idParamSchema.shape.id,
  key: z.string().regex(/^[a-z0-9-]{1,80}$/, 'Article invalide.'),
});
const slotParamSchema = z.object({ slotId: idParamSchema.shape.id });
/** Corps facultatif : noter le repas prévu dans un autre repas (dont une prise supplémentaire des préférences). */
const slotLogSchema = z.object({ meal: mealSchema.optional() }).strict();
const checkedSchema = z.object({ checked: z.boolean({ error: 'Coche : booléen attendu.' }) }).strict();
const slotsQuerySchema = z.object({ date: isoDateSchema });

export async function batchRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;

  // ── Plans ──

  app.get('/api/batch/plans', async (request): Promise<BatchPlanSummary[]> => listPlans(db, userIdOf(request)));

  app.post('/api/batch/plans', async (request, reply): Promise<BatchPlanSummary> => {
    const userId = userIdOf(request);
    const input = planRequestSchema.parse(request.body ?? {});
    const req = { ...input, appliances: input.appliances ?? getKitchen(db, userId).appliances };
    return reply.status(202).send(app.batch.createPlan(userId, req));
  });

  app.get('/api/batch/plans/:id', async (request): Promise<BatchPlan> => {
    const { id } = idParamSchema.parse(request.params);
    const plan = getPlan(db, userIdOf(request), id);
    if (!plan) throw notFound('Plan introuvable.');
    return plan;
  });

  app.delete('/api/batch/plans/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(db, 'DELETE FROM batch_plans WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Plan introuvable.');
    return reply.status(204).send();
  });

  app.post('/api/batch/plans/:id/recipes/:recipeId/replace', async (request, reply): Promise<BatchPlanSummary> => {
    const { id, recipeId } = recipeParamSchema.parse(request.params);
    return reply.status(202).send(app.batch.replaceRecipe(userIdOf(request), id, recipeId));
  });

  app.patch('/api/batch/plans/:id/shopping/:key', async (request): Promise<ShoppingItem> => {
    const { id, key } = shoppingParamSchema.parse(request.params);
    const userId = userIdOf(request);
    if (!getPlanRow(db, userId, id)) throw notFound('Plan introuvable.');
    const { checked } = checkedSchema.parse(request.body ?? {});
    const { changes } = run(
      db,
      'UPDATE batch_shopping SET checked = ? WHERE plan_id = ? AND user_id = ? AND key = ?',
      checked ? 1 : 0,
      id,
      userId,
      key,
    );
    if (changes === 0) throw notFound('Article introuvable.');
    const item = getPlan(db, userId, id)!.shopping.find((s) => s.key === key)!;
    return item;
  });

  // ── Créneaux (journal) ──

  app.get('/api/batch/slots', async (request): Promise<BatchMealSlot[]> => {
    const { date } = slotsQuerySchema.parse(request.query ?? {});
    return slotsForDate(db, userIdOf(request), date);
  });

  app.post('/api/batch/slots/:slotId/log', async (request, reply): Promise<DiaryEntry> => {
    const { slotId } = slotParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const slot = getSlot(db, userId, slotId);
    if (!slot) throw notFound('Repas prévu introuvable.');
    const { meal: targetMeal } = slotLogSchema.parse(request.body ?? {});
    assertUserMeals(db, userId, [targetMeal]);
    // Idempotent : un repas déjà noté renvoie l'entrée existante.
    if (slot.status === 'logged' && slot.logged_entry_id !== null) {
      const existing = getEntry(db, userId, slot.logged_entry_id);
      if (existing) return reply.status(200).send(existing);
    }
    const per100 = slotPer100(db, userId, slot.batch_recipe_id);
    if (!per100) throw notFound('Recette introuvable.');
    const lib = get<{ recipe_id: number | null }>(
      db,
      'SELECT recipe_id FROM batch_library WHERE id = ? AND user_id = ?',
      slot.batch_recipe_id,
      userId,
    );
    const recipeFood = lib?.recipe_id
      ? get<{ food_id: number | null }>(db, 'SELECT food_id FROM recipes WHERE id = ? AND user_id = ?', lib.recipe_id, userId)
      : undefined;
    const foodId = recipeFood?.food_id && getFoodRow(db, userId, recipeFood.food_id) ? recipeFood.food_id : null;
    const nowIso = app.deps.now().toISOString();
    const entry = transaction(db, () => {
      const e = insertEntry(
        db,
        userId,
        {
          date: slot.date,
          meal: targetMeal ?? slot.meal,
          food_id: foodId,
          name: slot.recipe_title.slice(0, 200),
          quantity_g: slot.portion_g,
          per100,
          origin: 'recipe',
        },
        nowIso,
      );
      run(db, "UPDATE batch_slots SET status = 'logged', logged_entry_id = ? WHERE id = ? AND user_id = ?", e.id, slotId, userId);
      return e;
    });
    return reply.status(201).send(entry);
  });

  app.post('/api/batch/slots/:slotId/skip', async (request): Promise<BatchMealSlot> => {
    const { slotId } = slotParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const slot = getSlot(db, userId, slotId);
    if (!slot) throw notFound('Repas prévu introuvable.');
    if (slot.status === 'logged' && slot.logged_entry_id !== null && getEntry(db, userId, slot.logged_entry_id)) {
      throw new AppError(409, 'CONFLICT', 'Ce repas est déjà noté dans le journal : supprimez l’entrée pour l’ignorer.');
    }
    run(db, "UPDATE batch_slots SET status = 'skipped', logged_entry_id = NULL WHERE id = ? AND user_id = ?", slotId, userId);
    return getSlot(db, userId, slotId)!;
  });

  // ── Bibliothèque ──

  app.get('/api/batch/library', async (request): Promise<BatchRecipe[]> => listLibrary(db, userIdOf(request)));

  app.post('/api/batch/library', async (request, reply): Promise<BatchRecipe> => {
    const userId = userIdOf(request);
    const { url } = importSchema.parse(request.body ?? {});
    const recipe = await importRecipeByUrl(db, app.recipeFetcher, userId, url, app.deps.now());
    return reply.status(201).send(recipe);
  });

  app.delete('/api/batch/library/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    if (!deleteLibraryRecipe(db, userIdOf(request), id)) throw notFound('Recette introuvable.');
    return reply.status(204).send();
  });

  // ── Ma cuisine ──

  app.get('/api/batch/kitchen', async (request): Promise<KitchenSettings> => getKitchen(db, userIdOf(request)));

  app.put('/api/batch/kitchen', async (request): Promise<KitchenSettings> => {
    const input = kitchenSchema.parse(request.body ?? {});
    return saveKitchen(db, userIdOf(request), input, app.deps.now().toISOString());
  });
}
