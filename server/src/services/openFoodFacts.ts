/**
 * Open Food Facts (ODbL) : produit par code-barres (API v2) et recherche texte (search-a-licious).
 * `fetch` est injecté (simulé dans les tests). Résultats mis en cache dans `foods` (source 'off').
 */
import type { AppLocale, Food, MicroKey, Micros } from '../../../shared/types';
import { all, transaction, type Db } from '../db/index';
import { AppError } from '../errors';
import type { FetchFn } from '../types';
import { getFoodBySource, rowToFood, upsertFoodBySource, type FoodBaseRow, type FoodData, type FoodI18n } from './foods';

const NON_METRIC_UNIT = /\b(oz|onces?|lbs?|pounds?|cups?|tasses?|tbsp|tsp|fl\.?)\b|°F/i;
const grams = new Intl.NumberFormat('fr-CH', { maximumFractionDigits: 1 });

/** Libellé de portion OFF, remplacé par « 30 g » s'il contient des unités non métriques (« 1 oz (28 g) »). */
export function metricServingLabel(servingSize: string | null, servingG: number): string {
  if (servingSize && !NON_METRIC_UNIT.test(servingSize)) return servingSize.slice(0, 80);
  return `${grams.format(servingG)} g`;
}

export const OFF_BASE_URL = 'https://world.openfoodfacts.org';
export const OFF_SEARCH_URL = 'https://search.openfoodfacts.org/search';
export const OFF_TIMEOUT_MS = 6000;
/** Durée de validité du cache local d'un produit. */
export const OFF_CACHE_DAYS = 30;
/** Nombre de produits demandés à la recherche (chacun est ensuite lu via l'API produit s'il n'est pas en cache). */
export const OFF_SEARCH_SIZE = 10;

/** Langues de l'application dont le nom OFF (`product_name_<langue>`) est lu et mis en cache. */
const OFF_LANGS: readonly AppLocale[] = ['fr', 'de', 'it', 'en'];

const PRODUCT_FIELDS = [
  'code', 'product_name', ...OFF_LANGS.map((l) => `product_name_${l}`), 'generic_name', 'generic_name_fr', 'brands',
  'categories', 'serving_size', 'serving_quantity', 'nutriments',
].join(',');

export const BARCODE_RE = /^\d{8,14}$/;

export interface OffDeps {
  db: Db;
  fetch: FetchFn;
  userAgent: string;
  now: () => Date;
  /** Racine de l'API produit (config OFF_BASE_URL), par défaut OFF_BASE_URL. */
  baseUrl?: string;
  /** Point d'accès de recherche (config OFF_SEARCH_URL), par défaut OFF_SEARCH_URL. */
  searchUrl?: string;
  /**
   * Langue de l'utilisateur (défaut : fr) : langue de recherche (`langs`), paramètre `lc` de l'API produit et nom
   * affiché (`product_name_<langue>`, repli sur `product_name`).
   */
  lang?: AppLocale;
}

const lang = (deps: OffDeps): AppLocale => deps.lang ?? 'fr';

/** OFF n'a pas pu être interrogé (réseau, délai, 5xx, réponse illisible). */
export class OffUnavailableError extends Error {
  override name = 'OffUnavailableError';
}

export const offUnavailable = () =>
  new AppError(503, 'UPSTREAM_UNAVAILABLE', 'Open Food Facts est injoignable pour le moment. Réessayez plus tard ou saisissez l’aliment manuellement.');
export const offNotFound = () =>
  new AppError(404, 'NOT_FOUND', 'Produit introuvable dans Open Food Facts. Vous pouvez le créer manuellement.');

// ───────────── Conversion des données OFF ─────────────

type Nutriments = Record<string, unknown>;

export interface OffProduct {
  code?: unknown;
  product_name?: unknown;
  product_name_fr?: unknown;
  product_name_de?: unknown;
  product_name_it?: unknown;
  product_name_en?: unknown;
  generic_name?: unknown;
  generic_name_fr?: unknown;
  brands?: unknown;
  categories?: unknown;
  serving_size?: unknown;
  serving_quantity?: unknown;
  nutriments?: Nutriments;
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const r2 = (n: number): number => Math.round(n * 100) / 100;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const nonNeg = (n: number | null): number | null => (n === null || n < 0 ? null : n);

/** Clés OFF (valeurs `_100g` exprimées en g) → clé MicroKey et facteur de conversion. */
const OFF_MICROS: ReadonlyArray<[string, MicroKey, number]> = [
  ['cholesterol', 'cholesterol_mg', 1e3],
  ['sodium', 'sodium_mg', 1e3],
  ['potassium', 'potassium_mg', 1e3],
  ['calcium', 'calcium_mg', 1e3],
  ['magnesium', 'magnesium_mg', 1e3],
  ['phosphorus', 'phosphorus_mg', 1e3],
  ['iron', 'iron_mg', 1e3],
  ['zinc', 'zinc_mg', 1e3],
  ['iodine', 'iodine_ug', 1e6],
  ['vitamin-a', 'vit_a_ug', 1e6],
  ['vitamin-b1', 'vit_b1_mg', 1e3],
  ['vitamin-b2', 'vit_b2_mg', 1e3],
  ['vitamin-b6', 'vit_b6_mg', 1e3],
  ['vitamin-b12', 'vit_b12_ug', 1e6],
  ['vitamin-pp', 'niacin_mg', 1e3],
  ['vitamin-b9', 'folate_ug', 1e6],
  ['folates', 'folate_ug', 1e6],
  ['pantothenic-acid', 'pantothenic_mg', 1e3],
  ['vitamin-c', 'vit_c_mg', 1e3],
  ['vitamin-d', 'vit_d_ug', 1e6],
  ['vitamin-e', 'vit_e_mg', 1e3],
];

/** Énergie maximale plausible pour 100 g (l'huile pure ≈ 900 kcal) ; au-delà, la donnée OFF est aberrante. */
export const OFF_MAX_KCAL = 1000;

/**
 * Énergie en kcal/100 g : energy-kcal_100g, sinon énergie en kJ / 4,184. null si inconnue ou aberrante
 * (> 1000 kcal/100 g, typiquement des kJ saisis dans le champ kcal).
 */
export function offKcal(n: Nutriments): number | null {
  const ok = (v: number | null): v is number => v !== null && v >= 0 && v <= OFF_MAX_KCAL;
  const kcal = toNum(n['energy-kcal_100g']);
  if (ok(kcal)) return r2(kcal);
  const kj = toNum(n['energy-kj_100g']) ?? toNum(n['energy_100g']);
  const fromKj = kj === null ? null : kj / 4.184;
  if (ok(fromKj)) return r2(fromKj);
  return null;
}

/** Libellé de catégorie : dernier élément de la liste OFF (« Desserts, Pâtes à tartiner » → « Pâtes à tartiner »). */
function offCategory(v: unknown): string | null {
  const parts = (text(v) ?? '').split(',').map((s) => s.trim().replace(/^[a-z]{2}:/, '')).filter(Boolean);
  return parts.at(-1) ?? null;
}

function offBrand(v: unknown): string | null {
  const raw = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').join(', ') : text(v);
  if (!raw) return null;
  const s = raw.split(',').map((b) => b.trim().replace(/^xx:/, '')).filter(Boolean).join(', ');
  return s ? s.slice(0, 120) : null;
}

/** Convertit un produit OFF en données d'aliment (valeurs pour 100 g). kcal = 0 si énergie inconnue. */
export function mapOffProduct(p: OffProduct, code: string): FoodData & { hasEnergy: boolean } {
  const n: Nutriments = p.nutriments ?? {};
  const kcal = offKcal(n);
  const g = (key: string): number | null => {
    const v = nonNeg(toNum(n[`${key}_100g`]));
    return v === null ? null : r3(Math.min(v, 100));
  };
  let salt = g('salt');
  if (salt === null) {
    const sodium = g('sodium');
    if (sodium !== null) salt = r3(sodium * 2.5);
  }
  const micros: Micros = {};
  for (const [offKey, key, factor] of OFF_MICROS) {
    if (micros[key] !== undefined) continue;
    const v = nonNeg(toNum(n[`${offKey}_100g`]));
    if (v !== null) micros[key] = r3(v * factor);
  }
  const servingQ = toNum(p.serving_quantity);
  const servingG = servingQ !== null && servingQ > 0 && servingQ <= 5000 ? r2(servingQ) : null;
  const servingSize = text(p.serving_size);
  // Nom de référence : `product_name` (langue principale du produit), sinon le premier nom par langue disponible.
  // Le nom affiché suit la langue de l'utilisateur (`i18n`, voir `rowToFood`), avec repli sur ce nom de référence.
  const i18n: FoodI18n = {};
  for (const lang of OFF_LANGS) {
    const n = text(p[`product_name_${lang}`]);
    if (n) i18n[lang] = { name: n.slice(0, 200) };
  }
  const name =
    text(p.product_name) ??
    OFF_LANGS.map((l) => i18n[l]?.name).find(Boolean) ??
    text(p.generic_name) ??
    text(p.generic_name_fr) ??
    `Produit ${code}`;
  return {
    barcode: code,
    name: name.slice(0, 200),
    i18n,
    brand: offBrand(p.brands),
    category: offCategory(p.categories),
    serving_g: servingG,
    serving_label: servingG === null ? null : metricServingLabel(servingSize, servingG),
    kcal: kcal ?? 0,
    protein_g: g('proteins') ?? 0,
    carbs_g: g('carbohydrates') ?? 0,
    fat_g: g('fat') ?? 0,
    fiber_g: g('fiber'),
    sugars_g: g('sugars'),
    sat_fat_g: g('saturated-fat'),
    salt_g: salt,
    micros,
    hasEnergy: kcal !== null,
  };
}

// ───────────── Appels HTTP ─────────────

async function getJson(deps: OffDeps, url: string, signal: AbortSignal): Promise<{ status: number; body: unknown }> {
  let res: Response;
  try {
    res = await deps.fetch(url, { headers: { 'User-Agent': deps.userAgent, Accept: 'application/json' }, signal });
  } catch (err) {
    throw new OffUnavailableError(err instanceof Error ? err.message : String(err));
  }
  if (res.status >= 500 || res.status === 429) throw new OffUnavailableError(`HTTP ${res.status}`);
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    if (res.status !== 404) throw new OffUnavailableError('réponse illisible');
  }
  return { status: res.status, body };
}

/** Lit un produit OFF : données, null si inconnu. Lève OffUnavailableError si OFF est injoignable. */
export async function fetchOffProduct(deps: OffDeps, code: string, signal?: AbortSignal): Promise<OffProduct | null> {
  const url = `${deps.baseUrl ?? OFF_BASE_URL}/api/v2/product/${code}.json?fields=${PRODUCT_FIELDS}&lc=${lang(deps)}`;
  const { status, body } = await getJson(deps, url, signal ?? AbortSignal.timeout(OFF_TIMEOUT_MS));
  const b = (body ?? {}) as { status?: unknown; product?: unknown };
  if (status === 404 || b.status === 0 || b.status === '0') return null;
  if (status >= 400) throw new OffUnavailableError(`HTTP ${status}`);
  if (typeof b.product !== 'object' || b.product === null) return null;
  return b.product as OffProduct;
}

function isFresh(row: FoodBaseRow, now: Date): boolean {
  const age = now.getTime() - Date.parse(row.updated_at);
  return Number.isFinite(age) && age < OFF_CACHE_DAYS * 24 * 3600 * 1000;
}

function cacheProduct(deps: OffDeps, code: string, data: FoodData): Food {
  upsertFoodBySource(deps.db, 'off', code, data, deps.now().toISOString());
  return rowToFood(getFoodBySource(deps.db, 'off', code)!, lang(deps));
}

/**
 * Produit par code-barres, avec cache local de 30 jours.
 * 404 NOT_FOUND si inconnu ; 503 UPSTREAM_UNAVAILABLE si OFF est injoignable et le produit absent du cache.
 */
export async function lookupBarcode(deps: OffDeps, code: string): Promise<Food> {
  const cached = getFoodBySource(deps.db, 'off', code);
  if (cached && isFresh(cached, deps.now())) return rowToFood(cached, lang(deps));
  let product: OffProduct | null;
  try {
    product = await fetchOffProduct(deps, code);
  } catch (err) {
    if (err instanceof OffUnavailableError) {
      if (cached) return rowToFood(cached, lang(deps));
      throw offUnavailable();
    }
    throw err;
  }
  if (!product) {
    if (cached) return rowToFood(cached, lang(deps));
    throw offNotFound();
  }
  const { hasEnergy: _ignored, ...data } = mapOffProduct(product, code);
  return cacheProduct(deps, code, data);
}

interface SearchHit {
  code?: unknown;
}

/**
 * Recherche texte en ligne : search-a-licious (codes des produits ayant des valeurs nutritionnelles),
 * puis lecture de chaque produit absent du cache via l'API v2 (en parallèle, même délai global).
 * Seuls les produits dont l'énergie est connue sont renvoyés ; ils sont mis en cache dans `foods`.
 * Lève OffUnavailableError si la recherche elle-même échoue.
 */
export async function searchOff(deps: OffDeps, q: string, size = OFF_SEARCH_SIZE): Promise<Food[]> {
  const signal = AbortSignal.timeout(OFF_TIMEOUT_MS);
  const params = new URLSearchParams({
    q: `${q} states_tags:"en:nutrition-facts-completed"`,
    page_size: String(size),
    langs: lang(deps),
    fields: 'code',
  });
  const { status, body } = await getJson(deps, `${deps.searchUrl ?? OFF_SEARCH_URL}?${params.toString()}`, signal);
  if (status >= 400) throw new OffUnavailableError(`HTTP ${status}`);
  const hits = (body as { hits?: unknown } | null)?.hits;
  if (!Array.isArray(hits)) throw new OffUnavailableError('réponse inattendue');
  const codes = [
    ...new Set(
      (hits as SearchHit[])
        .map((h) => (typeof h.code === 'string' ? h.code.trim() : typeof h.code === 'number' ? String(h.code) : ''))
        .filter((c) => BARCODE_RE.test(c)),
    ),
  ];
  if (codes.length === 0) return [];

  const now = deps.now();
  const cachedRows = new Map(
    all<FoodBaseRow>(
      deps.db,
      `SELECT * FROM foods WHERE source = 'off' AND source_id IN (${codes.map(() => '?').join(', ')})`,
      ...codes,
    ).map((r) => [r.source_id!, r]),
  );

  const fetched = await Promise.all(
    codes.map(async (code): Promise<[string, FoodData & { hasEnergy: boolean }] | null> => {
      const row = cachedRows.get(code);
      if (row && isFresh(row, now)) return null;
      try {
        const p = await fetchOffProduct(deps, code, signal);
        return p ? [code, mapOffProduct(p, code)] : null;
      } catch {
        return null; // produit ignoré (délai dépassé, erreur ponctuelle)
      }
    }),
  );

  const nowIso = now.toISOString();
  transaction(deps.db, () => {
    for (const entry of fetched) {
      // Énergie inconnue ou nulle : non mis en cache (sinon la recherche locale le proposerait ensuite).
      if (!entry || !entry[1].hasEnergy || !(entry[1].kcal > 0)) continue;
      const { hasEnergy: _h, ...data } = entry[1];
      upsertFoodBySource(deps.db, 'off', entry[0], data, nowIso);
    }
  });

  const out: Food[] = [];
  for (const code of codes) {
    const row = getFoodBySource(deps.db, 'off', code);
    if (!row) continue;
    // Énergie nulle ou inconnue (produit scanné incomplet, données incohérentes) : exclu de la recherche.
    if (!(row.kcal > 0)) continue;
    out.push(rowToFood(row, lang(deps)));
  }
  return out;
}
