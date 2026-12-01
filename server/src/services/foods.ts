import { z } from 'zod';
import type { Food, FoodSource, Macros, MicroKey, Micros } from '../../../shared/types';
import { MICRONUTRIENTS } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';

// ───────────── Schémas de validation des nutriments ─────────────

const MICRO_KEYS = MICRONUTRIENTS.map((m) => m.key) as [MicroKey, ...MicroKey[]];
const MICRO_KEY_SET = new Set<string>(MICRO_KEYS);

const nutrient = (label: string, max: number) =>
  z
    .number({ error: `${label} : nombre attendu.` })
    .refine(Number.isFinite, `${label} : nombre attendu.`)
    .min(0, `${label} : la valeur ne peut pas être négative.`)
    .max(max, `${label} : maximum ${max}.`);

/** Micronutriments : clés connues uniquement, valeurs ≥ 0. Les clés inconnues sont refusées. */
export const microsSchema = z
  .record(z.string(), nutrient('Micronutriment', 100_000), { error: 'Micronutriments invalides.' })
  .superRefine((obj, ctx) => {
    for (const k of Object.keys(obj)) {
      if (!MICRO_KEY_SET.has(k)) ctx.addIssue({ code: 'custom', message: `Micronutriment inconnu : ${k}.` });
    }
  })
  .transform((obj) => obj as Micros);

/** Nutriments pour 100 g (Macros + micros facultatifs). */
export const macrosShape = {
  kcal: nutrient('Énergie (kcal/100 g)', 1000),
  protein_g: nutrient('Protéines (g/100 g)', 100),
  carbs_g: nutrient('Glucides (g/100 g)', 100),
  fat_g: nutrient('Lipides (g/100 g)', 100),
  fiber_g: nutrient('Fibres (g/100 g)', 100).nullable().optional().transform((v) => v ?? null),
  sugars_g: nutrient('Sucres (g/100 g)', 100).nullable().optional().transform((v) => v ?? null),
  sat_fat_g: nutrient('Acides gras saturés (g/100 g)', 100).nullable().optional().transform((v) => v ?? null),
  salt_g: nutrient('Sel (g/100 g)', 100).nullable().optional().transform((v) => v ?? null),
};

export const per100Schema = z.object(
  { ...macrosShape, micros: microsSchema.optional() },
  { error: 'Valeurs nutritionnelles pour 100 g obligatoires.' },
);

export const quantitySchema = z
  .number({ error: 'Quantité : nombre de grammes attendu.' })
  .refine(Number.isFinite, 'Quantité : nombre attendu.')
  .positive('La quantité doit être supérieure à 0 g.')
  .max(5000, 'Quantité : maximum 5000 g.');

export const nameSchema = (label = 'Nom') =>
  z
    .string({ error: `${label} obligatoire.` })
    .trim()
    .min(1, `${label} obligatoire.`)
    .max(200, `${label} : 200 caractères au maximum.`);

const optionalText = (label: string, max: number) =>
  z
    .string({ error: `${label} : texte attendu.` })
    .trim()
    .max(max, `${label} : ${max} caractères au maximum.`)
    .nullable()
    .optional()
    .transform((v) => (v ? v : null));

/** Création / modification d'un aliment (FoodInput). */
export const foodInputSchema = z.object({
  ...macrosShape,
  name: nameSchema(),
  brand: optionalText('Marque', 120),
  category: optionalText('Catégorie', 120),
  barcode: z
    .preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
      z
        .string({ error: 'Code-barres : texte attendu.' })
        .trim()
        .regex(/^\d{8,14}$/, 'Code-barres invalide (8 à 14 chiffres).')
        .nullable()
        .optional(),
    )
    .transform((v) => v ?? null),
  serving_g: nutrient('Portion (g)', 5000).nullable().optional().transform((v) => (v ? v : null)),
  serving_label: optionalText('Libellé de portion', 80),
  micros: microsSchema.optional().transform((v) => v ?? {}),
  favorite: z.boolean({ error: 'Favori : booléen attendu.' }).optional(),
});
export type FoodInputParsed = z.infer<typeof foodInputSchema>;

// ───────────── Lignes SQL ↔ DTO ─────────────

/** Ligne `foods` (catalogue ou aliment personnel). */
export interface FoodBaseRow {
  id: number;
  user_id: number | null;
  source: FoodSource;
  source_id: string | null;
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  serving_g: number | null;
  serving_label: string | null;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
  micros: string;
  created_at: string;
  updated_at: string;
}

/** Ligne `foods` vue par un utilisateur : avec ses préférences (user_food_stats). */
export interface FoodRow extends FoodBaseRow {
  favorite: number;
  use_count: number;
  last_used_at: string | null;
}

/**
 * Sélection d'aliments vue par un utilisateur : préférences jointes. Paramètre positionnel n° 1 : userId.
 * À compléter par une clause WHERE incluant `VISIBLE` (paramètre suivant : userId).
 */
export const FOOD_SELECT = `SELECT f.*, COALESCE(s.favorite, 0) AS favorite, COALESCE(s.use_count, 0) AS use_count,
    s.last_used_at AS last_used_at
  FROM foods f LEFT JOIN user_food_stats s ON s.food_id = f.id AND s.user_id = ?`;
/** Visibilité : catalogue partagé (user_id NULL) ou aliments de l'utilisateur. Un paramètre : userId. */
export const VISIBLE = '(f.user_id IS NULL OR f.user_id = ?)';

export function parseMicros(json: string | null | undefined): Micros {
  if (!json) return {};
  try {
    const v = JSON.parse(json) as unknown;
    if (typeof v !== 'object' || v === null) return {};
    const out: Micros = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (MICRO_KEY_SET.has(k) && typeof n === 'number' && Number.isFinite(n)) out[k as MicroKey] = n;
    }
    return out;
  } catch {
    return {};
  }
}

export function rowToFood(r: FoodBaseRow & { favorite?: number }): Food {
  return {
    id: r.id,
    source: r.source,
    source_id: r.source_id,
    barcode: r.barcode,
    name: r.name,
    brand: r.brand,
    category: r.category,
    serving_g: r.serving_g,
    serving_label: r.serving_label,
    kcal: r.kcal,
    protein_g: r.protein_g,
    carbs_g: r.carbs_g,
    fat_g: r.fat_g,
    fiber_g: r.fiber_g,
    sugars_g: r.sugars_g,
    sat_fat_g: r.sat_fat_g,
    salt_g: r.salt_g,
    micros: parseMicros(r.micros),
    favorite: r.favorite === 1,
  };
}

/** Aliment visible par l'utilisateur (catalogue ou à lui), avec ses préférences ; undefined sinon. */
export function getFoodRow(db: Db, userId: number, id: number): FoodRow | undefined {
  return get<FoodRow>(db, `${FOOD_SELECT} WHERE f.id = ? AND ${VISIBLE}`, userId, id, userId);
}

export function getFood(db: Db, userId: number, id: number): Food | undefined {
  const r = getFoodRow(db, userId, id);
  return r ? rowToFood(r) : undefined;
}

/** Applique les favoris de l'utilisateur à des aliments du catalogue (résultats Open Food Facts). */
export function withUserFavorites(db: Db, userId: number, foods: Food[]): Food[] {
  if (foods.length === 0) return foods;
  const ids = foods.map((f) => f.id);
  const fav = new Set(
    all<{ food_id: number }>(
      db,
      `SELECT food_id FROM user_food_stats WHERE user_id = ? AND favorite = 1 AND food_id IN (${ids.map(() => '?').join(',')})`,
      userId,
      ...ids,
    ).map((r) => r.food_id),
  );
  return foods.map((f) => ({ ...f, favorite: fav.has(f.id) }));
}

/** Nutriments pour 100 g d'un aliment (forme MealItem.per100 / DiaryEntry.per100). */
export function foodPer100(f: Food): Macros & { micros: Micros } {
  return {
    kcal: f.kcal,
    protein_g: f.protein_g,
    carbs_g: f.carbs_g,
    fat_g: f.fat_g,
    fiber_g: f.fiber_g,
    sugars_g: f.sugars_g,
    sat_fat_g: f.sat_fat_g,
    salt_g: f.salt_g,
    micros: f.micros,
  };
}

/** Aliment par (source, source_id) — catalogue (swiss, off) ou aliment de recette ; sans préférences. */
export function getFoodBySource(db: Db, source: FoodSource, sourceId: string): FoodBaseRow | undefined {
  return get<FoodBaseRow>(db, 'SELECT * FROM foods WHERE source = ? AND source_id = ?', source, sourceId);
}

/** Données complètes d'un aliment à écrire (hors id, favori, compteurs). */
export interface FoodData extends Macros {
  barcode: string | null;
  name: string;
  brand: string | null;
  category: string | null;
  serving_g: number | null;
  serving_label: string | null;
  micros: Micros;
}

const DATA_COLUMNS = [
  'barcode', 'name', 'brand', 'category', 'serving_g', 'serving_label',
  'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugars_g', 'sat_fat_g', 'salt_g', 'micros',
] as const;

function dataValues(d: FoodData): Array<string | number | null> {
  return [
    d.barcode, d.name, d.brand, d.category, d.serving_g, d.serving_label,
    d.kcal, d.protein_g, d.carbs_g, d.fat_g, d.fiber_g, d.sugars_g, d.sat_fat_g, d.salt_g, JSON.stringify(d.micros),
  ];
}

/**
 * Insère ou met à jour un aliment identifié par (source, source_id) : catalogue (swiss, off : `ownerId` null) ou
 * aliment de recette (`ownerId` = propriétaire de la recette). Les préférences des utilisateurs sont conservées.
 */
export function upsertFoodBySource(
  db: Db,
  source: FoodSource,
  sourceId: string,
  data: FoodData,
  nowIso: string,
  ownerId: number | null = null,
): number {
  const setClause = DATA_COLUMNS.map((c) => `${c} = excluded.${c}`).join(', ');
  run(
    db,
    `INSERT INTO foods (user_id, source, source_id, ${DATA_COLUMNS.join(', ')}, created_at, updated_at)
     VALUES (?, ?, ?, ${DATA_COLUMNS.map(() => '?').join(', ')}, ?, ?)
     ON CONFLICT(source, source_id) DO UPDATE SET ${setClause}, updated_at = excluded.updated_at
     WHERE foods.user_id IS excluded.user_id`,
    ownerId,
    source,
    sourceId,
    ...dataValues(data),
    nowIso,
    nowIso,
  );
  return get<{ id: number }>(db, 'SELECT id FROM foods WHERE source = ? AND source_id = ?', source, sourceId)!.id;
}

/** Crée un aliment personnel sans identifiant source (custom, ai) appartenant à `userId`. */
export function insertFood(
  db: Db,
  userId: number,
  source: 'custom' | 'ai',
  data: FoodData,
  favorite: boolean,
  nowIso: string,
): number {
  const id = run(
    db,
    `INSERT INTO foods (user_id, source, source_id, ${DATA_COLUMNS.join(', ')}, created_at, updated_at)
     VALUES (?, ?, NULL, ${DATA_COLUMNS.map(() => '?').join(', ')}, ?, ?)`,
    userId,
    source,
    ...dataValues(data),
    nowIso,
    nowIso,
  ).lastInsertRowid;
  if (favorite) setFoodFavorite(db, userId, id, true);
  return id;
}

/** Met à jour les données d'un aliment personnel de l'utilisateur. */
export function updateFoodData(db: Db, userId: number, id: number, data: FoodData, nowIso: string): void {
  run(
    db,
    `UPDATE foods SET ${DATA_COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ? AND user_id = ?`,
    ...dataValues(data),
    nowIso,
    id,
    userId,
  );
}

/** Favori de l'utilisateur sur un aliment (catalogue ou personnel), dans user_food_stats. */
export function setFoodFavorite(db: Db, userId: number, foodId: number, favorite: boolean): void {
  run(
    db,
    `INSERT INTO user_food_stats (user_id, food_id, favorite) VALUES (?, ?, ?)
     ON CONFLICT(user_id, food_id) DO UPDATE SET favorite = excluded.favorite`,
    userId,
    foodId,
    favorite ? 1 : 0,
  );
}

/** Incrémente le compteur d'usage de l'utilisateur (classement de la recherche, « récents »). */
export function markFoodUsed(db: Db, userId: number, id: number, nowIso: string): void {
  run(
    db,
    `INSERT INTO user_food_stats (user_id, food_id, use_count, last_used_at) VALUES (?, ?, 1, ?)
     ON CONFLICT(user_id, food_id) DO UPDATE SET use_count = use_count + 1, last_used_at = excluded.last_used_at`,
    userId,
    id,
    nowIso,
  );
}

// ───────────── Recherche locale (FTS5) ─────────────

/**
 * Construit une requête FTS5 : chaque mot devient un préfixe (« pom » → "pom"*), tous les mots requis.
 * Les caractères spéciaux sont retirés (pas d'injection de syntaxe FTS). Les accents sont gérés par le
 * tokenizer (remove_diacritics 2), appliqué aussi aux termes de la requête.
 */
export function ftsQuery(q: string): string | null {
  const tokens = q
    .normalize('NFC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0)
    .slice(0, 8);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(' ');
}

/** Minuscules sans accents (« Pâtes » → « pates »). */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** Nombre maximal de candidats FTS reclassés en mémoire. */
const SEARCH_CANDIDATES = 200;

/**
 * Recherche locale : favoris, puis aliments les plus utilisés, puis pertinence. La pertinence combine
 * un bonus quand le premier mot du nom est le premier mot cherché (« Pomme, crue » avant « Pommes chips »
 * pour « pomme »), puis les aliments de référence avant le cache Open Food Facts, puis le rang bm25 (nom
 * pondéré), puis la longueur du nom.
 */
export function searchLocalFoods(db: Db, userId: number, q: string, limit: number): Food[] {
  const match = ftsQuery(q);
  if (!match) return [];
  // Catalogue partagé + aliments de l'utilisateur uniquement ; favoris et compteurs de l'utilisateur.
  const rows = all<FoodRow>(
    db,
    `SELECT f.*, COALESCE(s.favorite, 0) AS favorite, COALESCE(s.use_count, 0) AS use_count, s.last_used_at AS last_used_at
       FROM foods_fts
       JOIN foods f ON f.id = foods_fts.rowid
       LEFT JOIN user_food_stats s ON s.food_id = f.id AND s.user_id = ?
      WHERE foods_fts MATCH ? AND ${VISIBLE}
      ORDER BY favorite DESC, use_count DESC, bm25(foods_fts, 10.0, 3.0, 1.0) ASC, length(f.name) ASC, f.id ASC
      LIMIT ?`,
    userId,
    match,
    userId,
    Math.max(limit, SEARCH_CANDIDATES),
  );
  const first = fold(q).split(/[^\p{L}\p{N}]+/u).find(Boolean) ?? '';
  const tier = (name: string): number => {
    const words = fold(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (words[0] === first) return 0;
    if (words[0]?.startsWith(first)) return 1;
    return 2;
  };
  return rows
    .map((r, i) => ({ r, i, t: tier(r.name), off: r.source === 'off' ? 1 : 0 }))
    // À pertinence égale, les aliments de référence (base suisse, perso, recettes) passent avant le cache OFF.
    .sort(
      (a, b) =>
        b.r.favorite - a.r.favorite || b.r.use_count - a.r.use_count || a.t - b.t || a.off - b.off || a.i - b.i,
    )
    .slice(0, limit)
    .map((x) => rowToFood(x.r));
}
