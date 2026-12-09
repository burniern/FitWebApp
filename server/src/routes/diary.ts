import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { MealKey } from '../../../shared/types';
import type {
  DiaryCopyResponse,
  DiaryDay,
  DiaryEntry,
  DiaryShortcuts,
  DiarySummaryDay,
  WaterEntry,
} from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { badRequest, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import { idParamSchema, isoDateSchema } from '../services/dates';
import { createEntry, dayTotals, listEntries, listWater, mealTotals, updateEntry } from '../services/diary';
import { nameSchema, per100Schema, quantitySchema } from '../services/foods';
import { CUSTOM_KEY_RE, isUserMealKey, userMeals } from '../services/preferences';
import { copyEntries, mealShortcuts } from '../services/diaryCopy';
import { dayClock, dayTargets } from '../services/cycling';

const STANDARD_MEAL_KEYS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
const MEAL_ERROR = 'Repas invalide (petit-déjeuner, dîner, souper, collations ou prise ajoutée dans vos préférences).';

/**
 * Forme d'une clé de repas : repas standard ou prise supplémentaire `custom_<n>`. La présence d'une prise
 * supplémentaire dans les préférences de l'utilisateur est vérifiée ensuite (`assertUserMeals`).
 */
export const mealSchema = z
  .string({ error: MEAL_ERROR })
  .refine((k) => (STANDARD_MEAL_KEYS as readonly string[]).includes(k) || CUSTOM_KEY_RE.test(k), MEAL_ERROR)
  .transform((k) => k as MealKey);

/** 400 si une clé `custom_<n>` ne figure pas dans les préférences de l'utilisateur (jamais lue d'un autre compte). */
export function assertUserMeals(db: Db, userId: number, meals: ReadonlyArray<string | null | undefined>): void {
  for (const m of meals) {
    if (m !== null && m !== undefined && !isUserMealKey(db, userId, m)) {
      throw badRequest('Ce repas n’existe pas dans vos préférences : ajoutez-le d’abord dans Profil › Préférences.');
    }
  }
}
const originSchema = z.enum(['search', 'barcode', 'photo', 'manual', 'favorite', 'recipe', 'quick'], {
  error: 'Origine de l’entrée invalide.',
});
const foodIdSchema = z
  .number({ error: 'Identifiant d’aliment invalide.' })
  .int('Identifiant d’aliment invalide.')
  .positive('Identifiant d’aliment invalide.');

export const entryInputSchema = z
  .object({
    date: isoDateSchema,
    meal: mealSchema,
    quantity_g: quantitySchema,
    food_id: foodIdSchema.nullable().optional(),
    name: nameSchema().optional(),
    per100: per100Schema.optional(),
    origin: originSchema,
  })
  .superRefine((v, ctx) => {
    if (v.food_id === undefined || v.food_id === null) {
      if (!v.name) ctx.addIssue({ code: 'custom', path: ['name'], message: 'Nom obligatoire sans aliment de référence.' });
      if (!v.per100) {
        ctx.addIssue({
          code: 'custom',
          path: ['per100'],
          message: 'Valeurs nutritionnelles pour 100 g obligatoires sans aliment de référence.',
        });
      }
    }
  });

const batchSchema = z.object({
  entries: z
    .array(entryInputSchema, { error: 'Liste d’entrées attendue.' })
    .min(1, 'Au moins une entrée est requise.')
    .max(100, '100 entrées au maximum.'),
});

const entryUpdateSchema = z
  .object({ meal: mealSchema.optional(), quantity_g: quantitySchema.optional(), date: isoDateSchema.optional() })
  .refine((v) => v.meal !== undefined || v.quantity_g !== undefined || v.date !== undefined, {
    message: 'Aucune modification fournie.',
  });

const waterSchema = z.object({
  date: isoDateSchema,
  ml: z
    .number({ error: 'Quantité d’eau : nombre de ml attendu.' })
    .refine(Number.isFinite, 'Quantité d’eau : nombre attendu.')
    .min(1, 'Quantité d’eau : minimum 1 ml.')
    .max(3000, 'Quantité d’eau : maximum 3000 ml par ajout.'),
});

const dateParamSchema = z.object({ date: isoDateSchema });

const copySchema = z
  .object({
    from_date: isoDateSchema,
    from_meal: mealSchema.optional(),
    to_date: isoDateSchema,
    to_meal: mealSchema.optional(),
  })
  .strict();

export const MAX_SUMMARY_DAYS = 366;

const summarySchema = z
  .object({ from: isoDateSchema, to: isoDateSchema })
  .refine((v) => v.from <= v.to, { message: 'La date de début doit précéder la date de fin.' })
  .refine((v) => (Date.parse(v.to) - Date.parse(v.from)) / 86_400_000 + 1 <= MAX_SUMMARY_DAYS, {
    message: `Période trop longue (${MAX_SUMMARY_DAYS} jours au maximum).`,
  });

/** Repas actuel d'une entrée de l'utilisateur ; 404 si elle n'existe pas ou appartient à un autre compte. */
function currentEntryMeal(db: Db, userId: number, id: number): string {
  const row = get<{ meal: string }>(db, 'SELECT meal FROM diary_entries WHERE id = ? AND user_id = ?', id, userId);
  if (!row) throw notFound('Entrée du journal introuvable.');
  return row.meal;
}

export async function diaryRoutes(app: FastifyInstance): Promise<void> {
  const nowIso = () => app.deps.now().toISOString();

  app.get('/api/diary/summary', async (request): Promise<DiarySummaryDay[]> => {
    const parsed = summarySchema.safeParse(request.query ?? {});
    if (!parsed.success) throw badRequest(parsed.error.issues[0]?.message ?? 'Paramètres invalides.');
    const { from, to } = parsed.data;
    const { db } = app.deps;
    const userId = userIdOf(request);
    const food = all<{ date: string; kcal: number; protein_g: number; carbs_g: number; fat_g: number }>(
      db,
      `SELECT date, SUM(kcal) AS kcal, SUM(protein_g) AS protein_g, SUM(carbs_g) AS carbs_g, SUM(fat_g) AS fat_g
         FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date`,
      userId,
      from,
      to,
    );
    const water = all<{ date: string; ml: number }>(
      db,
      'SELECT date, SUM(ml) AS ml FROM water_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date',
      userId,
      from,
      to,
    );
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const days = new Map<string, DiarySummaryDay>();
    const day = (date: string) => {
      let d = days.get(date);
      if (!d) {
        d = { date, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, water_ml: 0 };
        days.set(date, d);
      }
      return d;
    };
    for (const f of food) {
      Object.assign(day(f.date), {
        kcal: r2(f.kcal),
        protein_g: r2(f.protein_g),
        carbs_g: r2(f.carbs_g),
        fat_g: r2(f.fat_g),
      });
    }
    for (const w of water) day(w.date).water_ml = r2(w.ml);
    return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
  });

  app.get('/api/diary/:date', async (request): Promise<DiaryDay> => {
    const { date } = dateParamSchema.parse(request.params);
    const { db } = app.deps;
    const userId = userIdOf(request);
    const entries = listEntries(db, userId, date);
    const water = listWater(db, userId, date);
    const byMeal = mealTotals(db, userId, entries);
    // Objectifs du jour concerné (jour d'entraînement ou de repos, phase 18).
    const targets = dayTargets(db, userId, date, dayClock(db, userId, app.deps.now(), app.deps.config.tz));
    return { date, entries, water, totals: dayTotals(entries, water), byMeal, targets };
  });

  /** Phase 19 : raccourcis des repas vides (« Comme hier », repas habituel). */
  app.get('/api/diary/:date/shortcuts', async (request): Promise<DiaryShortcuts> => {
    const { date } = dateParamSchema.parse(request.params);
    const { db } = app.deps;
    const userId = userIdOf(request);
    const meals = userMeals(db, userId)
      .filter((m) => m.enabled)
      .map((m) => m.key);
    return { date, meals: mealShortcuts(db, userId, date, meals) };
  });

  /** Phase 19 : copie d'un repas ou d'une journée (idempotente, sans l'eau, au plus J+7). */
  app.post('/api/diary/copy', async (request, reply): Promise<DiaryCopyResponse> => {
    const input = copySchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    const { today } = dayClock(db, userId, app.deps.now(), app.deps.config.tz);
    const result = transaction(db, () => copyEntries(db, userId, input, today, nowIso()));
    return reply.status(result.created.length > 0 ? 201 : 200).send(result);
  });

  app.post('/api/diary/entries', async (request, reply): Promise<DiaryEntry> => {
    const input = entryInputSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    assertUserMeals(db, userId, [input.meal]);
    const entry = transaction(db, () => createEntry(db, userId, input, nowIso()));
    return reply.status(201).send(entry);
  });

  app.post('/api/diary/entries/batch', async (request, reply): Promise<DiaryEntry[]> => {
    const { entries } = batchSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const now = nowIso();
    const userId = userIdOf(request);
    assertUserMeals(db, userId, entries.map((e) => e.meal));
    const created = transaction(db, () => entries.map((e) => createEntry(db, userId, e, now)));
    return reply.status(201).send(created);
  });

  app.put('/api/diary/entries/:id', async (request): Promise<DiaryEntry> => {
    const { id } = idParamSchema.parse(request.params);
    const patch = entryUpdateSchema.parse(request.body ?? {});
    const userId = userIdOf(request);
    // Ressource d'autrui : 404 avant toute validation du repas (pas de fuite d'information).
    const current = currentEntryMeal(app.deps.db, userId, id);
    // Prise supplémentaire retirée des préférences depuis : ses entrées restent modifiables (quantité, date) et
    // peuvent être déplacées vers un repas existant, mais aucune entrée ne peut y être ajoutée ou déplacée.
    if (patch.meal !== current) assertUserMeals(app.deps.db, userId, [patch.meal]);
    return updateEntry(app.deps.db, userId, id, patch);
  });

  app.delete('/api/diary/entries/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM diary_entries WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Entrée du journal introuvable.');
    return reply.status(204).send();
  });

  app.post('/api/diary/water', async (request, reply): Promise<WaterEntry> => {
    const { date, ml } = waterSchema.parse(request.body ?? {});
    const { db } = app.deps;
    const userId = userIdOf(request);
    const { lastInsertRowid } = run(
      db,
      'INSERT INTO water_entries (user_id, date, ml, created_at) VALUES (?, ?, ?, ?)',
      userId,
      date,
      ml,
      nowIso(),
    );
    return reply
      .status(201)
      .send(
        get<WaterEntry>(
          db,
          'SELECT id, date, ml, created_at FROM water_entries WHERE id = ? AND user_id = ?',
          lastInsertRowid,
          userId,
        ),
      );
  });

  app.delete('/api/diary/water/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(app.deps.db, 'DELETE FROM water_entries WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Ajout d’eau introuvable.');
    return reply.status(204).send();
  });
}
