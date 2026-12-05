import type {
  DayTotals,
  DiaryEntry,
  DiaryEntryInput,
  EntryOrigin,
  Macros,
  Meal,
  MealItem,
  MealKey,
  MealTotals,
  Micros,
  WaterEntry,
} from '../../../shared/types';
import { scaleMacros, sumMacros } from '../../../shared/nutrition';
import { all, get, run, type Db } from '../db/index';
import { notFound } from '../errors';
import { foodPer100, getFood, markFoodUsed, parseMicros } from './foods';
import { userLocale, userMeals } from './preferences';

export const MEAL_ORDER: readonly Meal[] = ['breakfast', 'lunch', 'dinner', 'snack'];

export type Per100 = Macros & { micros?: Micros };

interface EntryRow {
  id: number;
  date: string;
  meal: MealKey;
  food_id: number | null;
  name: string;
  quantity_g: number;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
  micros: string;
  per100: string;
  origin: EntryOrigin;
  created_at: string;
}

function parsePer100(json: string): Per100 {
  try {
    const v = JSON.parse(json) as Partial<Per100> & { micros?: unknown };
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    const nn = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    return {
      kcal: n(v.kcal),
      protein_g: n(v.protein_g),
      carbs_g: n(v.carbs_g),
      fat_g: n(v.fat_g),
      fiber_g: nn(v.fiber_g),
      sugars_g: nn(v.sugars_g),
      sat_fat_g: nn(v.sat_fat_g),
      salt_g: nn(v.salt_g),
      micros: parseMicros(JSON.stringify(v.micros ?? {})),
    };
  } catch {
    return { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {} };
  }
}

function rowToEntry(r: EntryRow): DiaryEntry {
  return {
    id: r.id,
    date: r.date,
    meal: r.meal,
    food_id: r.food_id,
    name: r.name,
    quantity_g: r.quantity_g,
    kcal: r.kcal,
    protein_g: r.protein_g,
    carbs_g: r.carbs_g,
    fat_g: r.fat_g,
    fiber_g: r.fiber_g,
    sugars_g: r.sugars_g,
    sat_fat_g: r.sat_fat_g,
    salt_g: r.salt_g,
    micros: parseMicros(r.micros),
    per100: parsePer100(r.per100),
    origin: r.origin,
    created_at: r.created_at,
  };
}

// Repas standard dans l'ordre de la journée, puis prises supplémentaires (custom_<n>) par clé.
const MEAL_SQL_ORDER = `CASE meal WHEN 'breakfast' THEN 0 WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 WHEN 'snack' THEN 3 ELSE 4 END, meal`;

export function getEntry(db: Db, userId: number, id: number): DiaryEntry | undefined {
  const r = get<EntryRow>(db, 'SELECT * FROM diary_entries WHERE id = ? AND user_id = ?', id, userId);
  return r ? rowToEntry(r) : undefined;
}

export function listEntries(db: Db, userId: number, date: string): DiaryEntry[] {
  return all<EntryRow>(
    db,
    `SELECT * FROM diary_entries WHERE user_id = ? AND date = ? ORDER BY ${MEAL_SQL_ORDER}, created_at, id`,
    userId,
    date,
  ).map(rowToEntry);
}

export function listWater(db: Db, userId: number, date: string): WaterEntry[] {
  return all<WaterEntry>(
    db,
    'SELECT id, date, ml, created_at FROM water_entries WHERE user_id = ? AND date = ? ORDER BY created_at, id',
    userId,
    date,
  );
}

/** Supprime la clé `micros` (Macros seuls). */
export function macrosOnly(m: Macros & { micros?: Micros }): Macros {
  return {
    kcal: m.kcal,
    protein_g: m.protein_g,
    carbs_g: m.carbs_g,
    fat_g: m.fat_g,
    fiber_g: m.fiber_g,
    sugars_g: m.sugars_g,
    sat_fat_g: m.sat_fat_g,
    salt_g: m.salt_g,
  };
}

export function dayTotals(entries: DiaryEntry[], water: WaterEntry[]): DayTotals {
  const s = sumMacros(entries);
  return { ...s, water_ml: Math.round(water.reduce((acc, w) => acc + w.ml, 0) * 100) / 100 };
}

/**
 * Totaux par repas : les 4 repas standard (toujours), chaque prise supplémentaire des préférences de
 * l'utilisateur, et toute autre clé présente dans les entrées (prise retirée des préférences depuis).
 */
export function mealTotals(db: Db, userId: number, entries: ReadonlyArray<DiaryEntry>): MealTotals {
  const keys: MealKey[] = [...MEAL_ORDER];
  for (const m of userMeals(db, userId)) if (!keys.includes(m.key)) keys.push(m.key);
  for (const e of entries) if (!keys.includes(e.meal)) keys.push(e.meal);
  return Object.fromEntries(keys.map((k) => [k, macrosOnly(sumMacros(entries.filter((e) => e.meal === k)))])) as MealTotals;
}

export function totalsForDate(db: Db, userId: number, date: string): DayTotals {
  return dayTotals(listEntries(db, userId, date), listWater(db, userId, date));
}

export interface EntryValues {
  date: string;
  meal: MealKey;
  food_id: number | null;
  name: string;
  quantity_g: number;
  per100: Per100;
  origin: EntryOrigin;
}

/** Insère une entrée : valeurs calculées pour la quantité (instantané) + per100 pour recalcul ultérieur. */
/** `v.food_id` doit être visible par l'utilisateur (vérifié par l'appelant). */
export function insertEntry(db: Db, userId: number, v: EntryValues, nowIso: string): DiaryEntry {
  const scaled = scaleMacros(v.per100, v.quantity_g);
  const per100: Per100 = { ...macrosOnly(v.per100), micros: v.per100.micros ?? {} };
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO diary_entries (user_id, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g,
       fiber_g, sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    v.date,
    v.meal,
    v.food_id,
    v.name,
    v.quantity_g,
    scaled.kcal,
    scaled.protein_g,
    scaled.carbs_g,
    scaled.fat_g,
    scaled.fiber_g,
    scaled.sugars_g,
    scaled.sat_fat_g,
    scaled.salt_g,
    JSON.stringify(scaled.micros),
    JSON.stringify(per100),
    v.origin,
    nowIso,
  );
  if (v.food_id !== null) markFoodUsed(db, userId, v.food_id, nowIso);
  return getEntry(db, userId, lastInsertRowid)!;
}

/**
 * Création depuis DiaryEntryInput (déjà validé) : depuis food_id (per100 lu en base) ou name + per100.
 * À appeler dans une transaction pour les créations multiples.
 */
export function createEntry(db: Db, userId: number, input: DiaryEntryInput, nowIso: string): DiaryEntry {
  if (input.food_id !== undefined && input.food_id !== null) {
    const food = getFood(db, userId, input.food_id, userLocale(db, userId));
    if (!food) throw notFound('Aliment introuvable.');
    return insertEntry(
      db,
      userId,
      {
        date: input.date,
        meal: input.meal,
        food_id: food.id,
        name: input.name?.trim() || food.name,
        quantity_g: input.quantity_g,
        per100: foodPer100(food),
        origin: input.origin,
      },
      nowIso,
    );
  }
  // Schéma zod : name et per100 garantis dans ce cas.
  return insertEntry(
    db,
    userId,
    {
      date: input.date,
      meal: input.meal,
      food_id: null,
      name: input.name!,
      quantity_g: input.quantity_g,
      per100: input.per100!,
      origin: input.origin,
    },
    nowIso,
  );
}

/** Recalcule une entrée existante (quantité, repas, date). */
export function updateEntry(
  db: Db,
  userId: number,
  id: number,
  patch: { meal?: MealKey; quantity_g?: number; date?: string },
): DiaryEntry {
  const cur = getEntry(db, userId, id);
  if (!cur) throw notFound('Entrée du journal introuvable.');
  const quantity = patch.quantity_g ?? cur.quantity_g;
  const scaled = scaleMacros(cur.per100, quantity);
  run(
    db,
    `UPDATE diary_entries SET date = ?, meal = ?, quantity_g = ?, kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?,
       fiber_g = ?, sugars_g = ?, sat_fat_g = ?, salt_g = ?, micros = ? WHERE id = ? AND user_id = ?`,
    patch.date ?? cur.date,
    patch.meal ?? cur.meal,
    quantity,
    scaled.kcal,
    scaled.protein_g,
    scaled.carbs_g,
    scaled.fat_g,
    scaled.fiber_g,
    scaled.sugars_g,
    scaled.sat_fat_g,
    scaled.salt_g,
    JSON.stringify(scaled.micros),
    id,
    userId,
  );
  return getEntry(db, userId, id)!;
}

/** Totaux (macros, sans micros) d'une liste d'éléments de repas. */
export function itemsTotals(items: MealItem[]): Macros & { micros: Micros } {
  return sumMacros(items.map((it) => scaleMacros(it.per100, it.quantity_g)));
}
