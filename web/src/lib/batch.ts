/**
 * Batch cooking (phase 9, docs/BATCH_COOKING.md) : logique d'affichage pure et testée.
 * Aucune IA : le serveur lit les recettes importées par lien et calcule ; l'interface met en forme (langue et unités
 * de l'utilisateur ; stockage toujours en métrique).
 * Les textes venant des sites sont des données non fiables : toujours rendus comme texte (jamais de HTML).
 */
import type {
  Aisle,
  Appliance,
  BatchMealSlot,
  BatchWarning,
  BatchPlanRequest,
  BatchPlanStatus,
  BatchRecipe,
  DietTag,
  ISODate,
  Meal,
  NutritionTargets,
  ShoppingItem,
} from '@shared/types';
import { AISLES, APPLIANCES, DEFAULT_RECIPE_SITES, MEALS } from '@shared/types';
import i18n, { lazyTexts } from '../i18n';
import { mealLabel } from './meals';
import {
  addDaysISO,
  formatGrams,
  formatKcal,
  formatList,
  formatNumber,
  formatQuantity as formatUnitQuantity,
  formatShortDate,
} from './format';
import { getUnitPreferences, gToOz, KG_PER_LB } from './units';

// ───────────── Libellés ─────────────

const DIET_KEYS: readonly DietTag[] = ['vegetarian', 'vegan', 'gluten_free', 'lactose_free', 'pork_free'];
export const DIETS: ReadonlyArray<{ key: DietTag; label: string }> = lazyTexts(() =>
  DIET_KEYS.map((key) => ({ key, label: i18n.t(`batch:diets.${key}`) })),
);

/** Appareils (ordre du contrat) avec libellés traduits. */
export const APPLIANCE_OPTIONS: ReadonlyArray<{ key: Appliance; label: string }> = lazyTexts(() =>
  APPLIANCES.map((a) => ({ key: a.key, label: applianceLabel(a.key) })),
);

/** Sites de recettes autorisés (docs/BATCH_COOKING.md), domaine nu ou `www.`. */
const SITE_LABELS: Record<string, string> = {
  'fooby.ch': 'Fooby',
  'bettybossi.ch': 'Betty Bossi',
  'swissmilk.ch': 'Swissmilk',
  'marmiton.org': 'Marmiton',
  'cuisineaz.com': 'CuisineAZ',
  'ricardocuisine.com': 'Ricardo',
  '750g.com': '750g',
};

/** Sites autorisés (source unique : DEFAULT_RECIPE_SITES du contrat). */
export const RECIPE_SITES: ReadonlyArray<{ domain: string; label: string }> = DEFAULT_RECIPE_SITES.map((domain) => ({
  domain,
  label: SITE_LABELS[domain] ?? domain,
}));

export const SITES_LIST_TEXT = RECIPE_SITES.map((s) => s.label).join(', ');

export const PLAN_STATUS_LABELS: Record<BatchPlanStatus, string> = lazyTexts(() => ({
  queued: i18n.t('batch:status.queued'),
  searching: i18n.t('batch:status.searching'),
  fetching: i18n.t('batch:status.fetching'),
  computing: i18n.t('batch:status.computing'),
  done: i18n.t('batch:status.done'),
  failed: i18n.t('batch:status.failed'),
}));

/** Étapes affichées pendant la génération (dans l'ordre). */
const STEP_KEYS = ['queued', 'fetching', 'computing', 'done'] as const;
export const PROGRESS_STEPS: ReadonlyArray<{ status: BatchPlanStatus; label: string }> = lazyTexts(() =>
  STEP_KEYS.map((status) => ({ status, label: i18n.t(`batch:steps.${status}`) })),
);

export const SLOT_STATUS_LABELS: Record<BatchMealSlot['status'], string> = lazyTexts(() => ({
  planned: i18n.t('batch:slot.planned'),
  logged: i18n.t('batch:slot.logged'),
  skipped: i18n.t('batch:slot.skipped'),
}));

export const isTerminalStatus = (s: BatchPlanStatus): boolean => s === 'done' || s === 'failed';

export function stepState(step: BatchPlanStatus, current: BatchPlanStatus): 'done' | 'current' | 'todo' {
  if (current === 'done') return 'done';
  const order: BatchPlanStatus[] = [...STEP_KEYS];
  const i = order.indexOf(step);
  // Phase 10 : plus de recherche automatique ; un ancien statut « searching » équivaut à la lecture.
  const c = order.indexOf(current === 'searching' ? 'fetching' : current);
  if (c < 0) return 'todo';
  if (i < c) return 'done';
  return i === c ? 'current' : 'todo';
}

export const mealLabelOf = (meal: Meal): string => mealLabel(meal);
export const applianceLabel = (a: Appliance): string =>
  APPLIANCES.some((x) => x.key === a) ? i18n.t(`batch:appliances.${a}`) : a;
export const aisleLabel = (a: Aisle): string => i18n.t(`batch:aisles.${AISLES.some((x) => x.key === a) ? a : 'autres'}`);
export const dietLabel = (d: DietTag): string => (DIET_KEYS.includes(d) ? i18n.t(`batch:diets.${d}`) : d);

// ───────────── Durées, quantités, périodes ─────────────

/** 45 → « 45 min », 150 → « 2 h 30 », 120 → « 2 h », 65 → « 1 h 05 ». */
export function formatMinutes(total: number | null | undefined): string {
  if (total === null || total === undefined || !Number.isFinite(total) || total < 0) return '–';
  const m = Math.round(total);
  if (m < 60) return i18n.t('batch:fmt.minutes', { m });
  const h = Math.floor(m / 60);
  const rest = m % 60;
  return rest === 0 ? i18n.t('batch:fmt.hours', { h }) : i18n.t('batch:fmt.hoursMinutes', { h, m: String(rest).padStart(2, '0') });
}

const PIECE_RE = /^pi[eè]ce(s|\(s\))?$/i;

/** Masse d'aliment en impérial : onces sous la livre, livres au-delà. */
function imperialMass(g: number): string {
  const lbG = KG_PER_LB * 1000;
  if (g >= lbG) return `${formatNumber(g / lbG, 2)} lb`;
  const oz = gToOz(g);
  return `${formatNumber(oz, oz < 10 ? 1 : 0)} oz`;
}

/** Portion d'aliment : « 350 g » (métrique) ou « 12 oz » (impérial). */
export function formatFoodMass(g: number | null | undefined): string {
  if (g === null || g === undefined || !Number.isFinite(g)) return formatGrams(g, 0);
  return getUnitPreferences().system === 'imperial' ? imperialMass(g) : formatGrams(g, 0);
}

/**
 * Quantité d'ingrédient (stockée en métrique) dans les unités de l'utilisateur : 1250 g → « 1,25 kg » ou « 2,76 lb »,
 * 1500 ml → « 1,5 l » ou « 50,7 fl oz », 2 pièce → « 2 pièces ».
 */
export function formatQuantity(quantity: number | null | undefined, unit: string | null | undefined): string {
  if (quantity === null || quantity === undefined || !Number.isFinite(quantity) || quantity <= 0) {
    return unit && !PIECE_RE.test(unit) ? unit : '';
  }
  const u = (unit ?? '').trim();
  const small = (v: number) => formatNumber(v, v < 10 ? 1 : 0);
  if (getUnitPreferences().system === 'imperial') {
    if (u === 'g' || u === 'kg') return imperialMass(u === 'kg' ? quantity * 1000 : quantity);
    if (u === 'ml' || u === 'l') return formatUnitQuantity('volume', u === 'l' ? quantity * 1000 : quantity, 1);
  }
  if (u === 'g') return quantity >= 1000 ? `${formatNumber(quantity / 1000, 2)} kg` : `${small(quantity)} g`;
  if (u === 'kg') return quantity < 1 ? `${small(quantity * 1000)} g` : `${formatNumber(quantity, 2)} kg`;
  if (u === 'ml') return quantity >= 1000 ? `${formatNumber(quantity / 1000, 2)} l` : `${small(quantity)} ml`;
  if (u === 'l') return quantity < 1 ? `${small(quantity * 1000)} ml` : `${formatNumber(quantity, 2)} l`;
  if (u === '' || PIECE_RE.test(u)) {
    const n = formatNumber(quantity, 1);
    return i18n.t(quantity > 1 ? 'batch:fmt.pieces' : 'batch:fmt.piece', { n });
  }
  return `${formatNumber(quantity, 1)} ${u}`;
}

/** « du 7 déc. au 10 déc. » ou « le 7 déc. ». */
export function formatPeriod(start: ISODate, days: number): string {
  if (days <= 1) return i18n.t('batch:fmt.periodOne', { date: formatShortDate(start) });
  return i18n.t('batch:fmt.period', { start: formatShortDate(start), end: formatShortDate(addDaysISO(start, days - 1)) });
}

export const formatPercent = (ratio: number): string => `${formatNumber(Math.max(0, Math.min(1, ratio)) * 100, 0)} %`;

// ───────────── Objectifs par repas ─────────────

/** Part de l'objectif quotidien par repas (docs/BATCH_COOKING.md §2). */
export const MEAL_SHARES: Record<Meal, number> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };

export function mealTarget(targets: Pick<NutritionTargets, 'kcal' | 'protein_g'>, meal: Meal): { kcal: number; protein_g: number } {
  const share = MEAL_SHARES[meal];
  return { kcal: Math.round(targets.kcal * share), protein_g: Math.round(targets.protein_g * share) };
}

// ───────────── Formulaire ─────────────

export const LIMITS = {
  days: { min: 1, max: 7 },
  recipes: { min: 1, max: 6 },
  session: { min: 30, max: 360, step: 15 },
  recipe: { min: 15, max: 240, step: 15 },
  people: { min: 0, max: 6 },
  exclusions: { max: 20, len: 40 },
  wishes: { max: 10, len: 40 },
} as const;

export function defaultBatchRequest(today: ISODate, appliances: Appliance[]): BatchPlanRequest {
  return {
    start_date: today,
    days: 4,
    meals: ['lunch', 'dinner'],
    recipe_count: 3,
    same_dish_lunch_dinner: true,
    max_session_minutes: 150,
    max_recipe_minutes: 90,
    diet: [],
    exclusions: [],
    wishes: [],
    extra_people: 0,
    appliances: [...appliances],
    use_library: true,
  };
}

/** Message d'erreur traduit ou null si la demande est valide. */
export function validateBatchRequest(r: BatchPlanRequest): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start_date)) return i18n.t('batch:validation.startDate');
  if (r.meals.length === 0) return i18n.t('batch:validation.meals');
  if (r.days < LIMITS.days.min || r.days > LIMITS.days.max) return i18n.t('batch:validation.days', LIMITS.days);
  if (r.recipe_count < LIMITS.recipes.min || r.recipe_count > LIMITS.recipes.max) return i18n.t('batch:validation.recipes', LIMITS.recipes);
  if (r.appliances.length === 0) return i18n.t('batch:validation.appliances');
  return null;
}

/** Ajoute un ou plusieurs mots-clés (séparés par des virgules), sans doublon (casse ignorée). */
export function addTags(
  list: readonly string[],
  raw: string,
  limits: { max: number; len: number },
): { list: string[]; error: string | null } {
  const out = [...list];
  let error: string | null = null;
  for (const part of raw.split(/[,;\n]/)) {
    const tag = part.replace(/\s+/g, ' ').trim();
    if (!tag) continue;
    if (tag.length > limits.len) {
      error = i18n.t('batch:validation.tagTooLong', { len: limits.len });
      continue;
    }
    if (out.some((t) => t.toLocaleLowerCase('fr-CH') === tag.toLocaleLowerCase('fr-CH'))) continue;
    if (out.length >= limits.max) {
      error = i18n.t('batch:validation.tooManyTags', { max: limits.max });
      break;
    }
    out.push(tag);
  }
  return { list: out, error };
}

export function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

// ───────────── Ma cuisine : ordre des rayons ─────────────

const AISLE_KEYS = AISLES.map((a) => a.key);

/** Permutation complète de AISLES : garde l'ordre fourni (valeurs connues, sans doublon), complète avec les manquants. */
export function normalizeAisleOrder(order: readonly string[] | null | undefined): Aisle[] {
  const out: Aisle[] = [];
  for (const k of order ?? []) {
    if ((AISLE_KEYS as string[]).includes(k) && !out.includes(k as Aisle)) out.push(k as Aisle);
  }
  for (const k of AISLE_KEYS) if (!out.includes(k)) out.push(k);
  return out;
}

/** Déplace l'élément `index` de `delta` positions (bornes respectées). */
export function moveItem<T>(list: readonly T[], index: number, delta: number): T[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [...list];
  const out = [...list];
  const [item] = out.splice(index, 1);
  out.splice(target, 0, item as T);
  return out;
}

// ───────────── Liste des courses ─────────────

export interface AisleGroup {
  aisle: Aisle;
  label: string;
  items: ShoppingItem[];
}

/** Regroupe par rayon dans l'ordre de l'utilisateur (rayons vides omis). */
export function groupShopping(items: readonly ShoppingItem[], order: readonly Aisle[]): AisleGroup[] {
  const full = normalizeAisleOrder(order);
  return full
    .map((aisle) => ({
      aisle,
      label: aisleLabel(aisle),
      items: items.filter((i) => (full.includes(i.aisle) ? i.aisle : 'autres') === aisle),
    }))
    .filter((g) => g.items.length > 0);
}

export const shoppingItemText = (i: ShoppingItem): string => {
  const q = formatQuantity(i.quantity, i.unit);
  return q ? `${i.label} : ${q}` : i.label;
};

/** Texte partagé (Messages, Notes…) : articles restants par rayon. */
export function shoppingShareText(items: readonly ShoppingItem[], order: readonly Aisle[], title?: string): string {
  const remaining = items.filter((i) => !i.checked);
  const lines = [title ?? i18n.t('batch:share.title')];
  for (const g of groupShopping(remaining, order)) {
    lines.push('', g.label);
    for (const i of g.items) lines.push(`- ${shoppingItemText(i)}`);
  }
  if (remaining.length === 0) lines.push('', i18n.t('batch:share.allChecked'));
  return lines.join('\n');
}

export function setChecked(items: readonly ShoppingItem[], key: string, checked: boolean): ShoppingItem[] {
  return items.map((i) => (i.key === key ? { ...i, checked } : i));
}

// ───────────── Plan ─────────────

const MEAL_ORDER = MEALS.map((m) => m.key);

/** Créneaux groupés par jour (ordre chronologique), repas dans l'ordre Petit-déjeuner → Collations. */
export function slotsByDay(slots: readonly BatchMealSlot[]): Array<{ date: ISODate; slots: BatchMealSlot[] }> {
  const map = new Map<ISODate, BatchMealSlot[]>();
  for (const s of slots) map.set(s.date, [...(map.get(s.date) ?? []), s]);
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, list]) => ({
      date,
      slots: [...list].sort((a, b) => MEAL_ORDER.indexOf(a.meal) - MEAL_ORDER.indexOf(b.meal)),
    }));
}

// ───────────── Recettes ─────────────

/** Lien externe : `https:` uniquement (sinon null → pas de lien). */
export function safeExternalUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

/**
 * Hôtes d'images connus des sites autorisés quand ils ne sont pas un sous-domaine du site lui-même (repli tant que
 * `PublicConfig.recipe_image_hosts` n'est pas chargée). Même liste que `KNOWN_IMAGE_HOSTS` du serveur
 * (server/src/services/recipeImageHosts.ts), reprise dans la CSP `img-src`.
 */
export const KNOWN_IMAGE_HOSTS: ReadonlyArray<string> = ['assets.afcdn.com', 'res.cloudinary.com', 'ucarecdn.com'];

/** Liste par défaut au format du serveur : « site », « *.site », hôtes connus. */
export const DEFAULT_IMAGE_HOSTS: ReadonlyArray<string> = [
  ...DEFAULT_RECIPE_SITES.flatMap((s) => [s, `*.${s}`]),
  ...KNOWN_IMAGE_HOSTS,
];

/**
 * Hôte autorisé selon une liste au format de `PublicConfig.recipe_image_hosts` (mêmes règles que la CSP) :
 * « *.site » = sous-domaines de site uniquement ; sinon nom d'hôte exact.
 */
export function imageHostAllowed(host: string, hosts: ReadonlyArray<string> = DEFAULT_IMAGE_HOSTS): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return false;
  return hosts.some((raw) => {
    const d = raw.toLowerCase();
    return d.startsWith('*.') ? h.endsWith(d.slice(1)) && h.length > d.length - 1 : h === d;
  });
}

/**
 * Photo d'une recette : URL **d'origine** du site (phase 10, plus de proxy), `https:` uniquement, sans identifiants
 * ni port, hôte autorisé par `hosts` (liste `recipe_image_hosts` du serveur, sinon liste par défaut). Sinon null
 * (illustration de repli).
 */
export function safeImageSrc(raw: string | null | undefined, hosts?: ReadonlyArray<string> | null): string | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  return imageHostAllowed(u.hostname, hosts && hosts.length > 0 ? hosts : DEFAULT_IMAGE_HOSTS) ? u.href : null;
}

/** Vérifie une adresse à importer : https et site autorisé. Message d'erreur ou null. */
export function checkImportUrl(raw: string): string | null {
  const t = raw.trim();
  if (!t) return i18n.t('batch:import.empty');
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return i18n.t('batch:import.invalid');
  }
  if (u.protocol !== 'https:') return i18n.t('batch:import.https');
  const host = u.hostname.toLowerCase();
  if (!RECIPE_SITES.some((s) => host === s.domain || host === `www.${s.domain}`)) {
    return i18n.t('batch:import.site', { sites: SITES_LIST_TEXT });
  }
  return null;
}

export function recipeTotalGrams(r: Pick<BatchRecipe, 'ingredients'>): number {
  return r.ingredients.reduce((s, i) => s + (i.grams ?? 0), 0);
}

/** Contrôle croisé avec la nutrition publiée par le site (écart > 25 % signalé). */
export function crossCheck(r: BatchRecipe): { computed: number; site: number; diffRatio: number; flagged: boolean } | null {
  if (r.site_nutrition_kcal_per_serving === null || !r.servings_original || r.servings_original <= 0) return null;
  const total = recipeTotalGrams(r);
  if (total <= 0) return null;
  const computed = (r.per100.kcal * total) / 100 / r.servings_original;
  const site = r.site_nutrition_kcal_per_serving;
  if (site <= 0) return null;
  const diffRatio = Math.abs(computed - site) / site;
  return { computed, site, diffRatio, flagged: diffRatio > 0.25 };
}

/**
 * Portion de l'utilisateur exprimée en portions publiées par le site (« ≈ 1,5 portion »), null si inconnu.
 * Les grammes du plan sont des poids crus d'ingrédients : ce repère aide à servir la bonne quantité une fois cuit.
 */
export function servingsEquivalent(r: Pick<BatchRecipe, 'ingredients' | 'servings_original'>, portionG: number): number | null {
  const total = recipeTotalGrams(r);
  if (!r.servings_original || r.servings_original <= 0 || total <= 0 || !(portionG > 0)) return null;
  return portionG / (total / r.servings_original);
}

/** « ≈ 1,5 portion du site » / « ≈ 2 portions du site ». */
export function formatServingsEquivalent(n: number | null): string | null {
  if (n === null || !Number.isFinite(n)) return null;
  const rounded = Math.round(n * 10) / 10;
  // Pluriel à partir de 2 (« 1,5 portion »), comme en français, quelle que soit la règle de la langue.
  return i18n.t('batch:fmt.servingsEq', { count: rounded >= 2 ? 2 : 1, n: formatNumber(rounded, 1) });
}

// ───────────── Avertissements du plan (phase 14) ─────────────

const WARNING_KEYS: ReadonlySet<string> = new Set([
  'default_targets',
  'recipes_needed',
  'session_too_long',
  'no_recipe_for_group',
  'few_recipes_for_group',
  'no_other_recipe',
  'partial_nutrition',
  'estimated_weights',
  'site_kcal_gap',
  'portion_clamped',
  'rejected',
]);
const REASON_KEYS: ReadonlySet<string> = new Set([
  'not_storable',
  'diet',
  'contains',
  'too_long',
  'missing_appliance',
  'uncertain_nutrition',
  'unknown_energy',
]);
const GROUP_KEYS: ReadonlySet<string> = new Set(['breakfast', 'main', 'snack']);
const MEAL_KEYS: ReadonlySet<string> = new Set(MEALS.map((m) => m.key));

const toNumber = (v: string | number | undefined): number | null => {
  if (v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Traduction d'une clé dynamique de l'espace `server`. Les types d'i18next lisent « _x » comme un suffixe de
 * contexte (`few_recipes_for_group` → `few` + contexte) : la clé est vérifiée à l'exécution (WARNING_KEYS…).
 */
const tServer = (key: string, values: Record<string, string>): string => i18n.t(key as 'server:batch.quoted', { replace: values });

function reasonText(r: NonNullable<BatchWarning['reasons']>[number]): string {
  const label = REASON_KEYS.has(r.key)
    ? tServer(`server:batch.reasons.${r.key}`, {
        diet: typeof r.params.diet === 'string' ? dietLabel(r.params.diet as DietTag) : '',
        term: String(r.params.term ?? ''),
      })
    : String(r.params.text ?? '');
  return i18n.t('server:batch.reasonCount', { reason: label, count: formatNumber(r.count, 0) });
}

/**
 * Texte d'un avertissement du plan dans la langue et les unités de l'utilisateur (masses et énergie converties).
 * Clé inconnue (ancien plan, texte libre) : texte français d'origine.
 */
export function batchWarningText(w: BatchWarning): string {
  if (!WARNING_KEYS.has(w.key)) return w.text;
  const p = w.params;
  const values: Record<string, string> = {};
  for (const [name, raw] of Object.entries(p)) values[name] = typeof raw === 'number' ? formatNumber(raw, 0) : raw;
  for (const name of ['kcal', 'site_kcal', 'target'] as const) {
    const v = toNumber(p[name]);
    if (v !== null) values[name] = formatKcal(v);
  }
  const grams = toNumber(p.grams);
  if (grams !== null) values.grams = formatFoodMass(grams);
  const minutes = toNumber(p.minutes);
  if (minutes !== null) values.minutes = formatMinutes(minutes);
  if (typeof p.group === 'string' && GROUP_KEYS.has(p.group)) {
    values.group = i18n.t(`server:batch.groups.${p.group as 'main'}`);
  }
  if (typeof p.meal === 'string' && MEAL_KEYS.has(p.meal)) values.meal = mealLabel(p.meal as Meal);
  if (w.key === 'default_targets') {
    // Objectifs par défaut du serveur (batchService) : 2000 kcal, 100 g de protéines par jour.
    values.kcal = formatKcal(2000);
    values.protein = formatGrams(100, 0);
  }
  if (w.titles) values.titles = formatList(w.titles.map((text) => i18n.t('server:batch.quoted', { text })));
  if (w.reasons) values.reasons = formatList(w.reasons.map(reasonText));
  return tServer(`server:batch.warnings.${w.key}`, values);
}
