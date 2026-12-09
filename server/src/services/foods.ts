import { z } from 'zod';
import type { AppLocale, Food, FoodSource, Macros, MicroKey, Micros } from '../../../shared/types';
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
  /** Noms, catégories et synonymes par langue (JSON `FoodI18n`, migration 013) ; NULL pour un aliment personnel. */
  i18n: string | null;
  /** Phase 19 (migration 018) : plat composé (1) et origine documentée de la portion du catalogue. */
  dish: number;
  serving_source: string | null;
  created_at: string;
  updated_at: string;
}

/** Textes d'un aliment du catalogue dans une langue. */
export interface FoodLangText {
  name: string;
  category?: string | null;
  synonyms?: string | null;
}
/** Textes par langue (base suisse : 4 langues officielles ; Open Food Facts : `product_name_<langue>`). */
export type FoodI18n = Partial<Record<AppLocale, FoodLangText>>;

const LOCALES: readonly AppLocale[] = ['fr', 'de', 'it', 'en'];

/** Lecture tolérante de la colonne `i18n` (JSON invalide ou inattendu → objet vide). */
export function parseFoodI18n(json: string | null | undefined): FoodI18n {
  if (!json) return {};
  try {
    const v = JSON.parse(json) as unknown;
    if (typeof v !== 'object' || v === null) return {};
    const out: FoodI18n = {};
    for (const lang of LOCALES) {
      const t = (v as Record<string, unknown>)[lang];
      if (typeof t !== 'object' || t === null) continue;
      const { name, category, synonyms } = t as Record<string, unknown>;
      if (typeof name !== 'string' || !name.trim()) continue;
      out[lang] = {
        name,
        category: typeof category === 'string' ? category : null,
        synonyms: typeof synonyms === 'string' ? synonyms : null,
      };
    }
    return out;
  } catch {
    return {};
  }
}

/** Nom et catégorie affichés dans la langue de l'utilisateur, avec repli sur les valeurs de référence. */
export function localizedFoodText(
  r: Pick<FoodBaseRow, 'name' | 'category' | 'i18n'>,
  lang: AppLocale,
): { name: string; category: string | null } {
  const t = parseFoodI18n(r.i18n)[lang];
  return { name: t?.name ?? r.name, category: t?.category ?? r.category };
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

/**
 * Ligne → DTO. `lang` : langue de l'utilisateur ; le nom et la catégorie suivent cette langue quand le catalogue la
 * fournit (base suisse, Open Food Facts), sinon le nom de référence (`foods.name`).
 */
export function rowToFood(r: FoodBaseRow & { favorite?: number }, lang: AppLocale = 'fr'): Food {
  const text = localizedFoodText(r, lang);
  return {
    id: r.id,
    source: r.source,
    source_id: r.source_id,
    barcode: r.barcode,
    name: text.name,
    brand: r.brand,
    category: text.category,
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
    dish: r.dish === 1,
    serving_source: r.serving_source === 'menuch' ? 'menuch' : null,
  };
}

/** Aliment visible par l'utilisateur (catalogue ou à lui), avec ses préférences ; undefined sinon. */
export function getFoodRow(db: Db, userId: number, id: number): FoodRow | undefined {
  return get<FoodRow>(db, `${FOOD_SELECT} WHERE f.id = ? AND ${VISIBLE}`, userId, id, userId);
}

export function getFood(db: Db, userId: number, id: number, lang: AppLocale = 'fr'): Food | undefined {
  const r = getFoodRow(db, userId, id);
  return r ? rowToFood(r, lang) : undefined;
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
  /** Textes par langue (catalogue) ; absent ou null pour un aliment personnel. */
  i18n?: FoodI18n | null;
}

const DATA_COLUMNS = [
  'barcode', 'name', 'brand', 'category', 'serving_g', 'serving_label',
  'kcal', 'protein_g', 'carbs_g', 'fat_g', 'fiber_g', 'sugars_g', 'sat_fat_g', 'salt_g', 'micros', 'i18n',
] as const;

function dataValues(d: FoodData): Array<string | number | null> {
  const i18n = d.i18n && Object.keys(d.i18n).length ? JSON.stringify(d.i18n) : null;
  return [
    d.barcode, d.name, d.brand, d.category, d.serving_g, d.serving_label,
    d.kcal, d.protein_g, d.carbs_g, d.fat_g, d.fiber_g, d.sugars_g, d.sat_fat_g, d.salt_g, JSON.stringify(d.micros), i18n,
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

/** Ligatures et lettres sans équivalent accentué, ramenées à leur graphie de base (« ß » → « ss », « œ » → « oe »). */
function unligature(s: string): string {
  return s.replace(/ß/g, 'ss').replace(/ẞ/g, 'SS').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE');
}

/** Translittération allemande des trémas (« Käse » → « Kaese ») : la recherche « kaese » trouve « Käse ». */
export function umlautToDigraph(s: string): string {
  return s.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue');
}

/**
 * Construit une requête FTS5 : chaque mot devient un préfixe (« pom » → "pom"*), tous les mots requis.
 * Les caractères spéciaux sont retirés (pas d'injection de syntaxe FTS). Les accents sont gérés par le
 * tokenizer (remove_diacritics 2), appliqué aussi aux termes de la requête ; « ß », « œ » et « æ » sont ramenés à
 * « ss », « oe » et « ae » (les index portent aussi ces graphies : colonne `extra`, migration 013).
 */
export function ftsQuery(q: string): string | null {
  const tokens = unligature(q.normalize('NFC'))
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

/** Repli de recherche : sans accents, ligatures développées (« Straße » → « strasse », « Œuf » → « oeuf »). */
export function searchFold(s: string): string {
  return fold(unligature(s.normalize('NFC')));
}

const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

/** Mots d'un nom sous ses deux graphies (« Käse » → « kase » et « kaese »). */
export function nameWords(name: string): { all: string[]; first: string[] } {
  const a = searchFold(name).split(WORD_SPLIT).filter(Boolean);
  const b = searchFold(umlautToDigraph(name.normalize('NFC'))).split(WORD_SPLIT).filter(Boolean);
  return { all: [...new Set([...a, ...b])], first: [...new Set([a[0] ?? '', b[0] ?? ''])].filter(Boolean) };
}

/** Termes d'une requête (repliés comme les noms). */
export function queryTerms(q: string): string[] {
  return searchFold(q).split(WORD_SPLIT).filter(Boolean).slice(0, 8);
}

/**
 * Proximité d'un nom avec la recherche : 0 = premier mot identique au premier terme, 1 = premier mot commençant par
 * le premier terme, 2 = tous les termes présents ailleurs dans le nom ; `null` = le nom ne contient pas tous les
 * termes (résultat trouvé par une autre langue, la marque, la catégorie ou un synonyme).
 */
export function nameTier(name: string, terms: string[]): number | null {
  if (terms.length === 0) return null;
  const words = nameWords(name);
  if (!terms.every((t) => words.all.some((w) => w.startsWith(t)))) return null;
  const first = terms[0]!;
  if (words.first.includes(first)) return 0;
  if (words.first.some((w) => w.startsWith(first))) return 1;
  return 2;
}

/** Rang de source à pertinence égale (0 = d'abord). */
const SOURCE_RANK: Partial<Record<FoodSource, number>> = { ciqual: 1, off: 2 };

/**
 * Plats composés (« Restaurant / plats ») sans texte de recherche : favoris et plats déjà utilisés d'abord, puis
 * ordre alphabétique du nom affiché (langue de l'utilisateur).
 */
export function listDishes(db: Db, userId: number, limit: number, lang: AppLocale = 'fr'): Food[] {
  const rows = all<FoodRow>(
    db,
    `${FOOD_SELECT} WHERE f.dish = 1 AND ${VISIBLE}
      ORDER BY favorite DESC, use_count DESC, f.name COLLATE NOCASE, f.id LIMIT 2000`,
    userId,
    userId,
  );
  const collator = new Intl.Collator(lang, { sensitivity: 'base' });
  return rows
    .map((r) => ({ r, food: rowToFood(r, lang) }))
    .sort((a, b) => b.r.favorite - a.r.favorite || b.r.use_count - a.r.use_count || collator.compare(a.food.name, b.food.name))
    .slice(0, limit)
    .map((x) => x.food);
}

/** Nombre maximal de candidats FTS reclassés en mémoire. */
const SEARCH_CANDIDATES = 200;

/** Pondérations bm25 des colonnes de foods_fts (name, brand, category, name_fr, name_de, name_it, name_en, extra). */
function foodBm25Weights(lang: AppLocale): string {
  const w = (l: AppLocale) => (l === lang ? 10 : 4);
  return [6, 3, 1, w('fr'), w('de'), w('it'), w('en'), 2].map((n) => n.toFixed(1)).join(', ');
}

/**
 * Recherche locale dans toutes les langues du catalogue (noms fr/de/it/en, marque, catégories, synonymes ; sans
 * accents, « ß » = « ss », « ä » = « ae »). Classement : favoris, puis aliments les plus utilisés, puis les aliments
 * dont le nom **dans la langue de l'utilisateur** contient la recherche (premier mot identique, puis premier mot
 * commençant par le premier terme, puis ailleurs), puis ceux trouvés par une autre langue ou un synonyme ; à
 * égalité, les aliments de référence (base suisse, perso, recettes) avant le cache Open Food Facts, puis le rang bm25
 * (langue de l'utilisateur pondérée), puis la longueur du nom.
 */
export function searchLocalFoods(
  db: Db,
  userId: number,
  q: string,
  limit: number,
  lang: AppLocale = 'fr',
  opts: { dishesOnly?: boolean } = {},
): Food[] {
  const match = ftsQuery(q);
  if (!match) return [];
  const dishFilter = opts.dishesOnly ? 'AND f.dish = 1' : '';
  // Catalogue partagé + aliments de l'utilisateur uniquement ; favoris et compteurs de l'utilisateur.
  const rows = all<FoodRow>(
    db,
    `SELECT f.*, COALESCE(s.favorite, 0) AS favorite, COALESCE(s.use_count, 0) AS use_count, s.last_used_at AS last_used_at
       FROM foods_fts
       JOIN foods f ON f.id = foods_fts.rowid
       LEFT JOIN user_food_stats s ON s.food_id = f.id AND s.user_id = ?
      WHERE foods_fts MATCH ? AND ${VISIBLE} ${dishFilter}
      ORDER BY favorite DESC, use_count DESC, bm25(foods_fts, ${foodBm25Weights(lang)}) ASC, length(f.name) ASC, f.id ASC
      LIMIT ?`,
    userId,
    match,
    userId,
    Math.max(limit, SEARCH_CANDIDATES),
  );
  const terms = queryTerms(q);
  return rows
    .map((r, i) => {
      const food = rowToFood(r, lang);
      return { r, food, i, t: nameTier(food.name, terms) ?? 3, off: SOURCE_RANK[r.source] ?? 0 };
    })
    // À pertinence égale, les aliments de référence (base suisse, perso, recettes) passent avant Ciqual (plats
    // français, noms en français et en anglais seulement), puis le cache OFF.
    .sort(
      (a, b) =>
        b.r.favorite - a.r.favorite || b.r.use_count - a.r.use_count || a.t - b.t || a.off - b.off || a.i - b.i,
    )
    .slice(0, limit)
    .map((x) => x.food);
}
