/**
 * Copie d'un repas ou d'une journée du journal (phase 19) et raccourcis des repas vides (« Comme hier »,
 * « Comme mardi », « votre petit-déjeuner habituel »). Calcul serveur, sans IA.
 *
 * - La copie reprend l'instantané de chaque entrée (nutriments pour 100 g, quantité, aliment de référence) :
 *   l'historique copié ne dépend pas d'une modification ultérieure de l'aliment.
 * - Idempotente : une entrée déjà copiée dans le repas cible (`copy_of` = entrée d'origine) n'est pas recopiée.
 * - L'eau n'est jamais copiée. Date cible au plus J+7 dans le fuseau de l'utilisateur.
 */
import type { DiaryCopyResponse, DiaryEntry, MealKey, MealShortcut, MealSuggestionSource } from '../../../shared/types';
import { PREVIOUS_WINDOW_DAYS, USUAL_WINDOW_DAYS, addDays, usualMeal } from '../../../shared/nutritionPlus';
import { all, get, run, type Db } from '../db/index';
import { badRequest } from '../errors';
import { getEntry, listEntries } from './diary';
import { markFoodUsed } from './foods';
import { isUserMealKey } from './preferences';

/** Copie au plus une semaine à l'avance. */
export const COPY_MAX_FUTURE_DAYS = 7;

interface CopySource {
  id: number;
  meal: MealKey;
  food_id: number | null;
}

/**
 * Copie les entrées de `fromDate` (un repas, ou toute la journée si `fromMeal` est absent) vers `toDate`.
 * Pour la copie d'une journée, chaque entrée garde son repas ; les prises supplémentaires retirées des préférences
 * depuis sont ignorées (comptées dans `skipped`). À appeler dans une transaction.
 */
export function copyEntries(
  db: Db,
  userId: number,
  req: { from_date: string; from_meal?: MealKey; to_date: string; to_meal?: MealKey },
  today: string,
  nowIso: string,
): DiaryCopyResponse {
  if (req.to_date > addDays(today, COPY_MAX_FUTURE_DAYS)) {
    throw badRequest('Copie impossible au-delà de 7 jours à l’avance.');
  }
  const sameDay = req.from_date === req.to_date;
  if (req.from_meal !== undefined) {
    if (req.to_meal === undefined) throw badRequest('Choisissez le repas de destination.');
    if (sameDay && req.from_meal === req.to_meal) throw badRequest('Choisissez un autre jour ou un autre repas.');
    if (!isUserMealKey(db, userId, req.to_meal)) {
      throw badRequest('Ce repas n’existe pas dans vos préférences : ajoutez-le d’abord dans Profil › Préférences.');
    }
  } else {
    if (req.to_meal !== undefined) throw badRequest('La copie d’une journée garde le repas de chaque aliment.');
    if (sameDay) throw badRequest('Choisissez un autre jour.');
  }

  const sources = all<CopySource>(
    db,
    `SELECT id, meal, food_id FROM diary_entries WHERE user_id = ? AND date = ? ${req.from_meal !== undefined ? 'AND meal = ?' : ''}
      ORDER BY created_at, id`,
    userId,
    req.from_date,
    ...(req.from_meal !== undefined ? [req.from_meal] : []),
  );
  if (sources.length === 0) throw badRequest('Rien à copier : ce repas est vide.');

  const created: DiaryEntry[] = [];
  let skipped = 0;
  for (const s of sources) {
    const meal = req.to_meal ?? s.meal;
    if (!isUserMealKey(db, userId, meal)) {
      skipped++;
      continue;
    }
    const exists = get<{ id: number }>(
      db,
      'SELECT id FROM diary_entries WHERE user_id = ? AND date = ? AND meal = ? AND copy_of = ? LIMIT 1',
      userId,
      req.to_date,
      meal,
      s.id,
    );
    if (exists) {
      skipped++;
      continue;
    }
    // Copie de l'instantané, aliment de référence compris s'il est toujours visible par l'utilisateur.
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO diary_entries (user_id, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g, fiber_g,
         sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at, copy_of)
       SELECT d.user_id, ?, ?, CASE WHEN f.id IS NOT NULL AND (f.user_id IS NULL OR f.user_id = d.user_id) THEN d.food_id END,
         d.name, d.quantity_g, d.kcal, d.protein_g, d.carbs_g, d.fat_g, d.fiber_g, d.sugars_g, d.sat_fat_g, d.salt_g, d.micros,
         d.per100, d.origin, ?, d.id
         FROM diary_entries d LEFT JOIN foods f ON f.id = d.food_id
        WHERE d.id = ? AND d.user_id = ?`,
      req.to_date,
      meal,
      nowIso,
      s.id,
      userId,
    );
    const entry = getEntry(db, userId, lastInsertRowid)!;
    if (entry.food_id !== null) markFoodUsed(db, userId, entry.food_id, nowIso);
    created.push(entry);
  }
  return { created, skipped };
}

function suggestion(db: Db, userId: number, date: string, meal: MealKey): MealSuggestionSource {
  const entries = listEntries(db, userId, date).filter((e) => e.meal === meal);
  return {
    date,
    meal,
    count: entries.length,
    kcal: Math.round(entries.reduce((a, e) => a + e.kcal, 0)),
    names: entries.slice(0, 5).map((e) => e.name),
  };
}

/**
 * Raccourcis des repas vides de `date` (repas des préférences + repas standard) : dernier repas identique saisi
 * dans les 7 jours précédents, et repas habituel (même ensemble d'aliments au moins 3 jours sur les 14 précédents).
 */
export function mealShortcuts(db: Db, userId: number, date: string, meals: readonly MealKey[]): Partial<Record<MealKey, MealShortcut>> {
  const from = addDays(date, -USUAL_WINDOW_DAYS);
  const to = addDays(date, -1);
  const rows = all<{ date: string; meal: MealKey; food_id: number | null; name: string }>(
    db,
    'SELECT date, meal, food_id, name FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date',
    userId,
    from,
    to,
  );
  const filled = new Set(
    all<{ meal: string }>(db, 'SELECT DISTINCT meal FROM diary_entries WHERE user_id = ? AND date = ?', userId, date).map((r) => r.meal),
  );
  const out: Partial<Record<MealKey, MealShortcut>> = {};
  for (const meal of meals) {
    if (filled.has(meal)) continue;
    const byDay = new Map<string, Array<{ food_id: number | null; name: string }>>();
    for (const r of rows) {
      if (r.meal !== meal) continue;
      const list = byDay.get(r.date) ?? [];
      list.push(r);
      byDay.set(r.date, list);
    }
    const days = [...byDay.keys()].sort();
    const lastDay = days.filter((d) => d >= addDays(date, -PREVIOUS_WINDOW_DAYS)).at(-1);
    const usual = usualMeal(days.map((d) => ({ date: d, items: byDay.get(d)! })));
    const shortcut: MealShortcut = {
      previous: lastDay ? suggestion(db, userId, lastDay, meal) : null,
      usual: usual ? { ...suggestion(db, userId, usual.date, meal), occurrences: usual.occurrences } : null,
    };
    if (shortcut.previous || shortcut.usual) out[meal] = shortcut;
  }
  return out;
}
