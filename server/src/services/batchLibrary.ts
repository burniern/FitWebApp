/**
 * Bibliothèque de recettes batch (par utilisateur) : lecture des pages, import par lien, conversion en DTO du
 * contrat, copie dans « Mes recettes ». Phase 10 : chaque recette est stockée **par utilisateur** (bibliothèque
 * personnelle) ; `recipe_page_cache` n'est qu'un cache technique de récupération (24 h, jamais affiché tel quel) ;
 * les photos ne sont plus copiées : `image_url` = URL d'origine validée (services/recipeImageHosts.ts).
 */
import type { Appliance, BatchIngredient, BatchRecipe, DietTag, Macros, MealItem } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError } from '../errors';
import { batchVocabulary, type MealGroup } from './batchData';
import { foldText } from './htmlText';
import { siteOfHost } from './netGuard';
import { analyzeRecipe, isBatchFriendly, storability, type StoredIngredient } from './recipeAnalysis';
import { FetchRefusedError, type RecipeFetcher } from './recipeFetcher';
import { extractRecipe, type ExtractedRecipe } from './recipeJsonLd';
import { publicImageUrl } from './recipeImageHosts';
import { insertRecipe } from './recipes';
import type { Candidate } from './batchPlanner';

/** Cache technique de récupération des pages (évite de solliciter un site deux fois de suite pour la même page). */
export const PAGE_CACHE_MS = 24 * 60 * 60 * 1000;
export const SEARCH_CACHE_MS = 24 * 60 * 60 * 1000;

export interface LibraryRow {
  id: number;
  user_id: number;
  origin: 'import' | 'search';
  meal_group: MealGroup | null;
  title: string;
  source_url: string;
  source_site: string;
  image_source_url: string | null;
  servings_original: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  total_minutes: number | null;
  ingredients: string;
  steps: string;
  appliances: string;
  diet_flags: string;
  per100: string;
  total_g: number;
  site_nutrition_kcal: number | null;
  nutrition_coverage: number;
  recipe_id: number | null;
  created_at: string;
  updated_at: string;
}

function parseArr<T>(json: string): T[] {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

export function parsePer100(json: string): Macros {
  try {
    const v = JSON.parse(json) as Partial<Macros>;
    const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
    const nn = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    return {
      kcal: n(v.kcal), protein_g: n(v.protein_g), carbs_g: n(v.carbs_g), fat_g: n(v.fat_g),
      fiber_g: nn(v.fiber_g), sugars_g: nn(v.sugars_g), sat_fat_g: nn(v.sat_fat_g), salt_g: nn(v.salt_g),
    };
  } catch {
    return { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };
  }
}

/** URL d'origine de la photo (https, hôte autorisé pour le site de la recette), sinon null. */
export const externalImageUrl = (row: Pick<LibraryRow, 'image_source_url' | 'source_site'>): string | null =>
  publicImageUrl(row.image_source_url, row.source_site);

export function rowToBatchRecipe(row: LibraryRow): BatchRecipe {
  const ingredients = parseArr<StoredIngredient>(row.ingredients).map(
    (i): BatchIngredient => ({
      original: i.original,
      quantity: i.quantity,
      unit: i.unit,
      grams: i.grams,
      grams_estimated: i.grams_estimated,
      food_id: i.food_id,
      food_name: i.food_name,
      aisle: i.aisle,
    }),
  );
  return {
    id: row.id,
    title: row.title,
    source_url: row.source_url,
    source_site: row.source_site,
    image_url: externalImageUrl(row),
    servings_original: row.servings_original,
    prep_minutes: row.prep_minutes,
    cook_minutes: row.cook_minutes,
    total_minutes: row.total_minutes,
    ingredients,
    steps: parseArr<string>(row.steps),
    appliances: parseArr<Appliance>(row.appliances),
    diet_flags: parseArr<DietTag>(row.diet_flags),
    per100: parsePer100(row.per100),
    site_nutrition_kcal_per_serving: row.site_nutrition_kcal,
    nutrition_coverage: row.nutrition_coverage,
    recipe_id: row.recipe_id,
  };
}

export function rowToCandidate(row: LibraryRow): Candidate {
  const ingredients = parseArr<StoredIngredient>(row.ingredients);
  const steps = parseArr<string>(row.steps);
  const main = ingredients
    .filter((i) => i.food_name && i.grams !== null && i.kind !== 'volume' && !i.negligible)
    .sort((a, b) => b.grams! - a.grams!)[0];
  return {
    id: row.id,
    title: row.title,
    group: row.meal_group ?? 'main',
    origin: row.origin,
    per100: parsePer100(row.per100),
    total_g: row.total_g,
    servings: row.servings_original,
    prep_minutes: row.prep_minutes,
    cook_minutes: row.cook_minutes,
    total_minutes: row.total_minutes,
    appliances: parseArr<Appliance>(row.appliances),
    diet_flags: parseArr<DietTag>(row.diet_flags),
    coverage: row.nutrition_coverage,
    // Conservation recalculée depuis le titre et les étapes (règles embarquées).
    storable: storability(row.title, steps).storable,
    main_ingredient: main ? main.food_name!.split(',')[0]!.trim() : null,
    batch_friendly: isBatchFriendly(row.title),
    site_kcal: row.site_nutrition_kcal,
    ingredients,
    steps,
  };
}

export function getLibraryRow(db: Db, userId: number, id: number): LibraryRow | undefined {
  return get<LibraryRow>(db, 'SELECT * FROM batch_library WHERE id = ? AND user_id = ?', id, userId);
}

export function listLibrary(db: Db, userId: number): BatchRecipe[] {
  return all<LibraryRow>(db, "SELECT * FROM batch_library WHERE user_id = ? AND origin = 'import' ORDER BY title COLLATE NOCASE, id", userId).map(
    rowToBatchRecipe,
  );
}

/** URL canonique pour le cache et l'unicité (sans fragment ni paramètres de suivi). */
export function canonicalUrl(raw: string): string {
  const u = new URL(raw);
  u.hash = '';
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|gclid|mc_)/i.test(k)) u.searchParams.delete(k);
  return u.toString();
}

/** Recette extraite d'une page (cache technique de 24 h, y compris l'absence de recette). */
export async function loadRecipePage(
  db: Db,
  fetcher: RecipeFetcher,
  url: string,
  now: Date,
): Promise<{ finalUrl: string; recipe: ExtractedRecipe | null }> {
  const key = canonicalUrl(url);
  const cached = get<{ final_url: string; status: string; data: string | null; fetched_at: string }>(
    db,
    'SELECT final_url, status, data, fetched_at FROM recipe_page_cache WHERE url = ?',
    key,
  );
  if (cached && now.getTime() - Date.parse(cached.fetched_at) < PAGE_CACHE_MS) {
    let recipe: ExtractedRecipe | null = null;
    if (cached.status === 'ok' && cached.data) {
      try {
        recipe = JSON.parse(cached.data) as ExtractedRecipe;
      } catch {
        recipe = null;
      }
    }
    return { finalUrl: cached.final_url, recipe };
  }
  let page: { finalUrl: string; html: string };
  try {
    page = await fetcher.fetchPage(key);
  } catch (err) {
    // Page absente ou interdite (4xx durable, robots.txt) : mémorisée comme « sans recette » (pas de nouvel essai).
    const durable =
      err instanceof FetchRefusedError &&
      (err.reason === 'robots' || (err.reason === 'http' && err.status !== undefined && err.status >= 400 && err.status < 500 && err.status !== 429));
    if (!durable) throw err;
    page = { finalUrl: key, html: '' };
  }
  const finalUrl = canonicalUrl(page.finalUrl);
  const recipe = page.html ? extractRecipe(page.html, finalUrl) : null;
  const save = (u: string) =>
    run(
      db,
      `INSERT INTO recipe_page_cache (url, final_url, status, data, fetched_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET final_url = excluded.final_url, status = excluded.status, data = excluded.data,
         fetched_at = excluded.fetched_at`,
      u,
      finalUrl,
      recipe ? 'ok' : 'no_recipe',
      recipe ? JSON.stringify(recipe) : null,
      now.toISOString(),
    );
  save(key);
  if (finalUrl !== key) save(finalUrl);
  return { finalUrl, recipe };
}

/** Enregistre (ou met à jour) une recette analysée dans la bibliothèque de l'utilisateur. Renvoie son id. */
export function upsertLibraryRecipe(
  db: Db,
  userId: number,
  origin: 'import' | 'search',
  group: MealGroup | null,
  finalUrl: string,
  site: string,
  r: ExtractedRecipe,
  nowIso: string,
): number {
  const a = analyzeRecipe(db, r);
  const values = [
    group ?? a.group,
    r.title,
    site,
    r.imageUrl,
    r.servings,
    r.prepMinutes,
    r.cookMinutes,
    r.totalMinutes,
    JSON.stringify(a.ingredients),
    JSON.stringify(r.steps),
    JSON.stringify(a.appliances),
    JSON.stringify(a.diet_flags),
    JSON.stringify(a.per100),
    a.total_g,
    r.siteKcalPerServing,
    a.coverage,
  ] as const;
  const existing = get<{ id: number; origin: string }>(
    db,
    'SELECT id, origin FROM batch_library WHERE user_id = ? AND source_url = ?',
    userId,
    finalUrl,
  );
  if (existing) {
    run(
      db,
      `UPDATE batch_library SET origin = ?, meal_group = COALESCE(meal_group, ?), title = ?, source_site = ?, image_source_url = ?,
         servings_original = ?, prep_minutes = ?, cook_minutes = ?, total_minutes = ?, ingredients = ?, steps = ?,
         appliances = ?, diet_flags = ?, per100 = ?, total_g = ?, site_nutrition_kcal = ?, nutrition_coverage = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
      existing.origin === 'import' ? 'import' : origin,
      ...values,
      nowIso,
      existing.id,
      userId,
    );
    return existing.id;
  }
  return run(
    db,
    `INSERT INTO batch_library (user_id, origin, meal_group, title, source_url, source_site, image_source_url, servings_original,
       prep_minutes, cook_minutes, total_minutes, ingredients, steps, appliances, diet_flags, per100, total_g,
       site_nutrition_kcal, nutrition_coverage, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    userId,
    origin,
    values[0],
    values[1],
    finalUrl,
    ...values.slice(2),
    nowIso,
    nowIso,
  ).lastInsertRowid;
}

/** Import par lien : 400 site non autorisé, 422 sans recette structurée, 502 site injoignable. */
export async function importRecipeByUrl(
  db: Db,
  fetcher: RecipeFetcher,
  userId: number,
  rawUrl: string,
  now: Date,
): Promise<BatchRecipe> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new AppError(400, 'VALIDATION', 'Adresse invalide.');
  }
  if (url.protocol !== 'https:') throw new AppError(400, 'VALIDATION', 'Seules les adresses https sont acceptées.');
  const site = siteOfHost(url.hostname, fetcher.sites);
  if (!site) {
    throw new AppError(400, 'VALIDATION', `Ce site n’est pas autorisé. Sites acceptés : ${fetcher.sites.join(', ')}.`, undefined, {
      key: 'batch_site_not_allowed',
      params: { sites: fetcher.sites.join(', ') },
    });
  }
  let page: { finalUrl: string; recipe: ExtractedRecipe | null };
  try {
    page = await loadRecipePage(db, fetcher, url.toString(), now);
  } catch (err) {
    if (err instanceof FetchRefusedError) {
      if (['host', 'protocol', 'credentials', 'port', 'private_ip'].includes(err.reason)) {
        throw new AppError(400, 'VALIDATION', err.message);
      }
      if (err.reason === 'robots' || err.reason === 'content_type' || (err.reason === 'http' && (err.status ?? 0) < 500)) {
        throw new AppError(422, 'VALIDATION', `Page illisible : ${err.message}`);
      }
      throw new AppError(502, 'UPSTREAM_UNAVAILABLE', err.message);
    }
    throw err;
  }
  if (!page.recipe) throw new AppError(422, 'VALIDATION', 'Aucune recette structurée trouvée sur cette page.');
  const finalSite = siteOfHost(new URL(page.finalUrl).hostname, fetcher.sites) ?? site;
  const id = transaction(db, () =>
    upsertLibraryRecipe(db, userId, 'import', null, page.finalUrl, finalSite, page.recipe!, now.toISOString()),
  );
  return rowToBatchRecipe(getLibraryRow(db, userId, id)!);
}

/** Supprime de la bibliothèque : effacée si aucun plan ne l'utilise, sinon simplement retirée de la liste. */
export function deleteLibraryRecipe(db: Db, userId: number, id: number): boolean {
  const row = getLibraryRow(db, userId, id);
  if (!row) return false;
  const used =
    get<{ n: number }>(
      db,
      `SELECT (SELECT COUNT(*) FROM batch_plan_recipes WHERE user_id = ? AND batch_recipe_id = ?)
            + (SELECT COUNT(*) FROM batch_slots WHERE user_id = ? AND batch_recipe_id = ?) AS n`,
      userId,
      id,
      userId,
      id,
    )?.n ?? 0;
  if (used > 0) run(db, "UPDATE batch_library SET origin = 'search' WHERE id = ? AND user_id = ?", id, userId);
  else run(db, 'DELETE FROM batch_library WHERE id = ? AND user_id = ?', id, userId);
  return true;
}

/** Copie la recette dans « Mes recettes » (une seule fois) ; renvoie l'id de la recette. */
export function copyToMyRecipes(db: Db, userId: number, id: number, nowIso: string): number | null {
  const row = getLibraryRow(db, userId, id);
  if (!row) return null;
  if (row.recipe_id !== null && get(db, 'SELECT id FROM recipes WHERE id = ? AND user_id = ?', row.recipe_id, userId)) {
    return row.recipe_id;
  }
  const per100 = parsePer100(row.per100);
  const ingredients = parseArr<StoredIngredient>(row.ingredients);
  const items: MealItem[] = ingredients
    .filter((i) => i.grams !== null && i.grams > 0)
    .map((i) => ({
      food_id: i.per100 ? i.food_id : null,
      // Ingrédient non relié : nutrition moyenne du plat (même calcul que le batch cooking).
      name: (i.per100 ? i.original : `${i.original} (estimé)`).slice(0, 200),
      quantity_g: Math.min(5000, Math.round(i.grams! * 10) / 10),
      per100: i.per100 ?? per100,
    }));
  if (items.length === 0) return null;
  const unmatched = ingredients.filter((i) => !i.per100 && !i.negligible).map((i) => i.original);
  const steps = parseArr<string>(row.steps);
  const notes = [
    `Source : ${row.source_site} — ${row.source_url}`,
    unmatched.length ? `Ingrédients non reliés à la base suisse : ${unmatched.join(' ; ')}` : null,
    '',
    'Étapes :',
    ...steps.map((s, i) => `${i + 1}. ${s}`),
  ]
    .filter((l) => l !== null)
    .join('\n')
    .slice(0, 8000);
  const recipeId = insertRecipe(
    db,
    userId,
    { name: row.title.slice(0, 200), servings: row.servings_original && row.servings_original > 0 ? row.servings_original : 1, notes, items },
    nowIso,
  );
  run(db, 'UPDATE batch_library SET recipe_id = ? WHERE id = ? AND user_id = ?', recipeId, id, userId);
  return recipeId;
}

/** Requêtes de recherche (sans IA) pour un groupe de repas : envies, vocabulaire embarqué, variantes végétariennes. */
export function buildQueries(
  group: MealGroup,
  wishes: string[],
  vegetarian: boolean,
  rand: () => number,
  max: number,
): string[] {
  const voc = batchVocabulary().groups[group];
  const base = vegetarian ? voc.vegetarian : voc.any;
  const shuffled = [...base];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  const out: string[] = [];
  const cleanWishes = wishes.map((w) => w.trim()).filter(Boolean);
  if (group === 'main') {
    for (const w of cleanWishes) out.push(vegetarian && !/v[ée]g[ée]/i.test(w) ? `${w} végétarien` : w);
  } else {
    // Envies appliquées aux autres repas seulement si elles en relèvent (« granola », « muffins »…).
    for (const w of cleanWishes) if (base.some((b) => foldText(b).includes(foldText(w)))) out.push(w);
  }
  for (const q of shuffled) if (!out.includes(q)) out.push(q);
  return [...new Set(out.map((q) => q.slice(0, 60)))].slice(0, max);
}
