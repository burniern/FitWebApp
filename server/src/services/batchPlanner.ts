/**
 * Choix et équilibrage déterministes du batch cooking (sans IA, sans aléatoire non reproductible) :
 * filtres, objectifs par repas, portions, score, sélection, répartition sur les jours, mise à l'échelle,
 * liste des courses agrégée et ordre de la session de préparation.
 */
import type {
  Aisle,
  Appliance,
  BatchPlanRequest,
  Macros,
  Meal,
  NutritionTargets,
  ShoppingItem,
} from '../../../shared/types';
import { AISLES, MEALS } from '../../../shared/types';
import { containsTerm, type MealGroup } from './batchData';
import { foldText } from './htmlText';
import type { StoredIngredient } from './recipeAnalysis';

/** Part par défaut de l'objectif quotidien par repas (docs/BATCH_COOKING.md §2) ; le compte peut les modifier (préférences). */
export const MEAL_SHARES: Record<Meal, number> = { breakfast: 0.25, lunch: 0.35, dinner: 0.3, snack: 0.1 };
export const PORTION_MIN_G = 120;
export const PORTION_MAX_G = 900;
/** Au-delà, la portion est jugée peu réaliste (pénalité de score) sans être refusée. */
export const PORTION_SOFT_MAX_G = 650;
export const MIN_COVERAGE = 0.6;
export const DEFAULT_TARGETS = { kcal: 2000, protein_g: 100 };

export const groupOfMeal = (m: Meal): MealGroup => (m === 'breakfast' ? 'breakfast' : m === 'snack' ? 'snack' : 'main');
const MEAL_LABEL = Object.fromEntries(MEALS.map((m) => [m.key, m.label])) as Record<Meal, string>;
export const GROUP_LABEL: Record<MealGroup, string> = { breakfast: 'le petit-déjeuner', main: 'le dîner et le souper', snack: 'les collations' };

/** Recette candidate (bibliothèque) prête pour le choix. */
export interface Candidate {
  id: number;
  title: string;
  group: MealGroup;
  origin: 'import' | 'search';
  per100: Macros;
  total_g: number;
  servings: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  total_minutes: number | null;
  appliances: Appliance[];
  diet_flags: BatchPlanRequest['diet'];
  coverage: number;
  storable: boolean;
  main_ingredient: string | null;
  batch_friendly: boolean;
  site_kcal: number | null;
  ingredients: StoredIngredient[];
  steps: string[];
}

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mélange reproductible (Fisher-Yates). */
export function shuffle<T>(items: readonly T[], rand: () => number): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

// ───────────── Filtres ─────────────

const APPLIANCE_LABEL: Record<Appliance, string> = {
  oven: 'four',
  hob: 'plaques de cuisson',
  microwave: 'micro-ondes',
  food_processor: 'robot cuiseur',
  blender: 'mixeur',
  pressure_cooker: 'autocuiseur',
  slow_cooker: 'mijoteuse',
  rice_cooker: 'cuiseur à riz',
  steamer: 'cuit-vapeur',
  air_fryer: 'air fryer',
  grill: 'gril / plancha',
};
const DIET_LABEL: Record<string, string> = {
  vegetarian: 'végétarien',
  vegan: 'végétalien',
  gluten_free: 'sans gluten',
  lactose_free: 'sans lactose',
  pork_free: 'sans porc',
};

/** Raison du rejet (français) ou null si la recette convient. */
export function rejectReason(req: BatchPlanRequest, c: Candidate): string | null {
  if (!c.storable) return 'ne se conserve pas';
  for (const d of req.diet) if (!c.diet_flags.includes(d)) return `non compatible ${DIET_LABEL[d] ?? d}`;
  const haystack = [c.title, ...c.ingredients.map((i) => `${i.original} ${i.name}`)].map(foldText);
  for (const ex of req.exclusions) {
    const e = foldText(ex).trim();
    if (e && haystack.some((h) => containsTerm(h, e))) return `contient « ${ex} »`;
  }
  if (c.total_minutes !== null && c.total_minutes > req.max_recipe_minutes) return `trop longue (${c.total_minutes} min)`;
  const missing = c.appliances.filter((a) => !req.appliances.includes(a));
  if (missing.length) return `appareil manquant : ${missing.map((a) => APPLIANCE_LABEL[a]).join(', ')}`;
  if (c.coverage < MIN_COVERAGE) return `nutrition trop incertaine (${Math.round(c.coverage * 100)} % des ingrédients reliés)`;
  if (!(c.per100.kcal > 0)) return 'valeur énergétique inconnue';
  return null;
}

// ───────────── Objectifs et portions ─────────────

export type MealTargets = Partial<Record<Meal, { kcal: number; protein_g: number }>>;

/** Objectifs par repas : `shares` = parts de l'objectif quotidien (préférences du compte ; défaut MEAL_SHARES). */
export function mealTargets(
  targets: Pick<NutritionTargets, 'kcal' | 'protein_g'> | null,
  meals: Meal[],
  shares: Readonly<Record<Meal, number>> = MEAL_SHARES,
): MealTargets {
  const t = targets ?? DEFAULT_TARGETS;
  const out: MealTargets = {};
  for (const m of meals) out[m] = { kcal: Math.round(t.kcal * shares[m]), protein_g: Math.round(t.protein_g * shares[m]) };
  return out;
}

/** Portion (g) visant l'objectif kcal, bornée à 120–900 g. */
export function portionFor(per100: Macros, kcalTarget: number): number {
  if (!(per100.kcal > 0)) return PORTION_MIN_G;
  const g = (kcalTarget / per100.kcal) * 100;
  return Math.round(Math.min(PORTION_MAX_G, Math.max(PORTION_MIN_G, g)));
}

export function scaleMacros(per100: Macros, grams: number): Macros {
  const f = grams / 100;
  const r = (v: number) => Math.round(v * f * 10) / 10;
  const n = (v: number | null) => (v === null ? null : r(v));
  return {
    kcal: Math.round(per100.kcal * f),
    protein_g: r(per100.protein_g),
    carbs_g: r(per100.carbs_g),
    fat_g: r(per100.fat_g),
    fiber_g: n(per100.fiber_g),
    sugars_g: n(per100.sugars_g),
    sat_fat_g: n(per100.sat_fat_g),
    salt_g: n(per100.salt_g),
  };
}

/** Score déterministe d'une recette pour un objectif de repas (plus haut = meilleur). */
export function scoreCandidate(
  c: Candidate,
  target: { kcal: number; protein_g: number },
  req: BatchPlanRequest,
  jitter: number,
): number {
  const portion = portionFor(c.per100, target.kcal);
  const kcal = (portion * c.per100.kcal) / 100;
  const prot = (portion * c.per100.protein_g) / 100;
  const kcalDev = Math.abs(kcal - target.kcal) / Math.max(1, target.kcal);
  const protDev =
    prot < target.protein_g ? (target.protein_g - prot) / Math.max(1, target.protein_g) : (0.25 * (prot - target.protein_g)) / Math.max(1, target.protein_g);
  const time = Math.min(1.5, (c.total_minutes ?? req.max_recipe_minutes) / Math.max(1, req.max_recipe_minutes));
  const title = foldText(c.title);
  const wish = req.wishes.some((w) => foldText(w).trim() && title.includes(foldText(w).trim())) ? 0.15 : 0;
  // Portions irréalistes (essai réel : sauce bolognaise aux lentilles à 900 g, curry à 820 g) : pénalité si la
  // portion dépasse ~1,6 portion publiée par le site ou 650 g (plat peu dense, accompagnement non chiffré).
  const servingG = c.servings && c.servings > 0 && c.total_g > 0 ? c.total_g / c.servings : null;
  const oversize =
    (servingG ? 0.2 * Math.min(1, Math.max(0, portion / servingG - 1.6) / 1.4) : 0) +
    0.2 * Math.min(1, Math.max(0, portion - PORTION_SOFT_MAX_G) / (PORTION_MAX_G - PORTION_SOFT_MAX_G));
  return (
    1 -
    0.45 * Math.min(1, kcalDev) -
    0.35 * Math.min(1, protDev) -
    oversize -
    0.1 * time +
    0.1 * ((c.coverage - MIN_COVERAGE) / (1 - MIN_COVERAGE)) +
    (c.batch_friendly ? 0.05 : 0) +
    // Bibliothèque (recettes importées par l'utilisateur) : prioritaire.
    (c.origin === 'import' ? 0.3 : 0) +
    wish +
    0.04 * jitter
  );
}

// ───────────── Sélection ─────────────

export interface Selection {
  byGroup: Record<MealGroup, Candidate[]>;
  ranked: Array<{ id: number; group: MealGroup; score: number }>;
  warnings: string[];
}

/** Nombre de recettes par groupe (au moins 1 par groupe couvert ; 2 pour dîner + souper sans même plat). */
export function recipesPerGroup(req: BatchPlanRequest): { counts: Record<MealGroup, number>; warnings: string[] } {
  const counts: Record<MealGroup, number> = { breakfast: 0, main: 0, snack: 0 };
  const groups = (['main', 'breakfast', 'snack'] as MealGroup[]).filter((g) => req.meals.some((m) => groupOfMeal(m) === g));
  const warnings: string[] = [];
  for (const g of groups) counts[g] = 1;
  const needTwoMains = req.meals.includes('lunch') && req.meals.includes('dinner') && !req.same_dish_lunch_dinner && req.days > 0;
  if (needTwoMains) counts.main = 2;
  const minimum = groups.reduce((s, g) => s + counts[g], 0);
  let extra = req.recipe_count - minimum;
  if (extra < 0) {
    warnings.push(
      `${minimum} recettes sont nécessaires pour les repas choisis (au lieu de ${req.recipe_count}).`,
    );
    extra = 0;
  }
  const order: MealGroup[] = groups.includes('main') ? ['main', 'breakfast', 'snack', 'main'] : ['breakfast', 'snack'];
  let i = 0;
  while (extra > 0 && groups.length > 0) {
    const g = order[i % order.length]!;
    if (groups.includes(g)) {
      counts[g]++;
      extra--;
    }
    i++;
  }
  return { counts, warnings };
}

/** Choisit les recettes : meilleur score, ingrédient principal varié, temps de session respecté si possible. */
export function selectRecipes(
  req: BatchPlanRequest,
  candidates: Candidate[],
  targets: MealTargets,
  seed: number,
  exclude: ReadonlySet<number> = new Set(),
): Selection {
  const rand = prng(seed);
  const { counts, warnings } = recipesPerGroup(req);
  const byGroup: Record<MealGroup, Candidate[]> = { breakfast: [], main: [], snack: [] };
  const ranked: Selection['ranked'] = [];
  const usedMain = new Set<string>();
  let sessionMinutes = 0;
  for (const g of ['main', 'breakfast', 'snack'] as MealGroup[]) {
    if (counts[g] === 0) continue;
    const meals = req.meals.filter((m) => groupOfMeal(m) === g);
    const t = {
      kcal: meals.reduce((s, m) => s + (targets[m]?.kcal ?? 0), 0) / meals.length,
      protein_g: meals.reduce((s, m) => s + (targets[m]?.protein_g ?? 0), 0) / meals.length,
    };
    const pool = candidates
      .filter((c) => c.group === g && !exclude.has(c.id))
      .map((c) => ({ c, score: scoreCandidate(c, t, req, rand()) }))
      .sort((a, b) => b.score - a.score || a.c.id - b.c.id);
    for (const p of pool) ranked.push({ id: p.c.id, group: g, score: Math.round(p.score * 1000) / 1000 });
    const chosen: Candidate[] = [];
    const passes = [
      (c: Candidate) => !usedMain.has(c.main_ingredient ?? `#${c.id}`) && sessionMinutes + activeMinutes(c) <= req.max_session_minutes,
      (c: Candidate) => sessionMinutes + activeMinutes(c) <= req.max_session_minutes,
      () => true,
    ];
    for (const [pass, ok] of passes.entries()) {
      for (const { c } of pool) {
        if (chosen.length >= counts[g]) break;
        if (chosen.includes(c) || !ok(c)) continue;
        if (pass === 2) warnings.push(`Temps de préparation total supérieur à ${req.max_session_minutes} min.`);
        chosen.push(c);
        usedMain.add(c.main_ingredient ?? `#${c.id}`);
        sessionMinutes += activeMinutes(c);
      }
    }
    if (chosen.length === 0) warnings.push(`Aucune recette convenable trouvée pour ${GROUP_LABEL[g]}.`);
    else if (chosen.length < counts[g]) warnings.push(`Seulement ${chosen.length} recette(s) trouvée(s) pour ${GROUP_LABEL[g]}.`);
    byGroup[g] = chosen;
  }
  return { byGroup, ranked, warnings: [...new Set(warnings)] };
}

/** Temps actif estimé d'une recette (préparation ; à défaut, total). */
export function activeMinutes(c: Pick<Candidate, 'prep_minutes' | 'total_minutes'>): number {
  return c.prep_minutes ?? c.total_minutes ?? 30;
}

// ───────────── Répartition ─────────────

export interface PlannedSlot {
  date: string;
  meal: Meal;
  recipe: Candidate;
  portion_g: number;
  nutrition: Macros;
}

export function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Répartit les recettes sur les jours et repas (jamais le même plat au dîner et au souper si au moins 2 plats). */
export function distribute(req: BatchPlanRequest, byGroup: Record<MealGroup, Candidate[]>, targets: MealTargets): PlannedSlot[] {
  const slots: PlannedSlot[] = [];
  const meals = MEALS.map((m) => m.key).filter((m) => req.meals.includes(m));
  for (let d = 0; d < req.days; d++) {
    const date = addDays(req.start_date, d);
    for (const meal of meals) {
      const list = byGroup[groupOfMeal(meal)];
      if (list.length === 0) continue;
      const n = list.length;
      const idx = meal === 'dinner' && meals.includes('lunch') && n >= 2 ? (d + 1) % n : d % n;
      const recipe = list[idx]!;
      const portion = portionFor(recipe.per100, targets[meal]?.kcal ?? 600);
      slots.push({ date, meal, recipe, portion_g: portion, nutrition: scaleMacros(recipe.per100, portion) });
    }
  }
  return slots;
}

/** Facteur de mise à l'échelle des quantités de chaque recette (portions de l'utilisateur + convives). */
export function recipeScales(slots: PlannedSlot[], extraPeople: number): Map<number, number> {
  const out = new Map<number, number>();
  const byRecipe = new Map<number, PlannedSlot[]>();
  for (const s of slots) byRecipe.set(s.recipe.id, [...(byRecipe.get(s.recipe.id) ?? []), s]);
  for (const [id, list] of byRecipe) {
    const r = list[0]!.recipe;
    const userG = list.reduce((s, x) => s + x.portion_g, 0);
    const perServing = r.total_g > 0 && r.servings ? r.total_g / r.servings : userG / list.length;
    const needed = userG + extraPeople * list.length * perServing;
    const scale = r.total_g > 0 ? needed / r.total_g : (list.length * (1 + extraPeople)) / (r.servings ?? 1);
    out.set(id, Math.round(scale * 100) / 100);
  }
  return out;
}

/** Avertissements par recette retenue (couverture, poids estimés, écart avec la valeur publiée). */
export function recipeWarnings(c: Candidate): string[] {
  const w: string[] = [];
  if (c.coverage < 0.8) w.push(`Nutrition partielle pour « ${c.title} » : ${Math.round(c.coverage * 100)} % des ingrédients reliés à la base suisse.`);
  if (c.ingredients.some((i) => i.grams_estimated && !i.negligible)) w.push(`Poids estimés (pièces, cuillères) pour « ${c.title} ».`);
  if (c.site_kcal !== null && c.total_g > 0 && c.servings) {
    const ours = (c.per100.kcal * c.total_g) / c.servings / 100;
    if (Math.abs(ours - c.site_kcal) / c.site_kcal > 0.25) {
      w.push(
        `Écart de plus de 25 % avec la valeur publiée par le site pour « ${c.title} » (site : ${Math.round(c.site_kcal)} kcal, calcul : ${Math.round(ours)} kcal par portion).`,
      );
    }
  }
  return w;
}

export function portionWarnings(slots: PlannedSlot[], targets: MealTargets): string[] {
  const out = new Set<string>();
  for (const s of slots) {
    if (s.portion_g === PORTION_MIN_G || s.portion_g === PORTION_MAX_G) {
      const t = targets[s.meal]?.kcal ?? 0;
      if (Math.abs(s.nutrition.kcal - t) / Math.max(1, t) > 0.1) {
        out.add(`Portion bornée à ${s.portion_g} g pour « ${s.recipe.title} » (${MEAL_LABEL[s.meal]}) : ${s.nutrition.kcal} kcal au lieu de ${t} kcal.`);
      }
    }
  }
  return [...out];
}

// ───────────── Liste des courses ─────────────

export interface ScaledRecipe {
  id: number;
  ingredients: StoredIngredient[];
  scale: number;
}

type Amount = { unit: 'g' | 'ml' | 'pièce' | null; value: number | null; grams: number | null };

function amountOf(ing: StoredIngredient, scale: number): Amount {
  const grams = ing.grams === null ? null : ing.grams * scale;
  if (ing.quantity === null || ing.unit === null) return { unit: null, value: null, grams };
  if (ing.kind === 'volume' && ing.grams !== null && Math.abs(ing.grams - ing.quantity) > 0.05 * ing.quantity) {
    // Cuillères de solides (farine, épices) : achetés au poids.
    return { unit: 'g', value: grams, grams };
  }
  const unit = ing.unit === 'g' || ing.unit === 'ml' || ing.unit === 'pièce' ? ing.unit : null;
  return unit ? { unit, value: ing.quantity * scale, grams } : { unit: null, value: null, grams };
}

const ceilTo = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** Arrondi pratique et unité d'affichage (g/kg, ml/l, pièce(s)). */
export function practical(unit: Amount['unit'], value: number | null): { quantity: number | null; unit: string | null } {
  if (unit === null || value === null || !(value > 0)) return { quantity: null, unit: null };
  const r = (n: number) => Math.round(n * 100) / 100;
  if (unit === 'g' || unit === 'ml') {
    if (value >= 1000) return { quantity: r(ceilTo(value / 1000, 0.05)), unit: unit === 'g' ? 'kg' : 'l' };
    const step = value < 10 ? 1 : value < 100 ? 5 : 10;
    return { quantity: r(ceilTo(value, step)), unit };
  }
  const q = value < 2 ? ceilTo(value, 0.5) : Math.ceil(value - 1e-9);
  return { quantity: q, unit: q <= 1 ? 'pièce' : 'pièces' };
}

const slug = (s: string) =>
  foldText(s)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'article';

/** Liste des courses agrégée (doublons fusionnés), triée selon l'ordre des rayons de l'utilisateur. */
export function buildShopping(recipes: ScaledRecipe[], aisleOrder: readonly Aisle[]): Array<Omit<ShoppingItem, 'checked'>> {
  interface Acc {
    key: string;
    label: string;
    aisle: Aisle;
    parts: Amount[];
    from: Set<number>;
  }
  const map = new Map<string, Acc>();
  const byLabel = new Map<string, string>();
  for (const r of recipes) {
    for (const ing of r.ingredients) {
      if (ing.equipment) continue;
      const label = ing.name ? ing.name.charAt(0).toUpperCase() + ing.name.slice(1) : ing.original;
      // Même libellé (« Persil » relié dans une recette, non relié dans l'autre) : un seul article.
      const own = ing.food_id !== null ? `f${ing.food_id}` : slug(ing.name);
      const base = map.has(own) ? own : (byLabel.get(foldText(label)) ?? own);
      const acc = map.get(base) ?? { key: base, label, aisle: ing.aisle, parts: [], from: new Set<number>() };
      acc.parts.push(amountOf(ing, r.scale));
      acc.from.add(r.id);
      map.set(base, acc);
      if (!byLabel.has(foldText(label))) byLabel.set(foldText(label), base);
    }
  }
  const items: Array<Omit<ShoppingItem, 'checked'>> = [];
  for (const acc of map.values()) {
    const withQty = acc.parts.filter((p) => p.unit !== null && p.value !== null);
    let unit: Amount['unit'] = null;
    let value: number | null = null;
    const units = new Set(withQty.map((p) => p.unit));
    if (units.size === 1) {
      unit = withQty[0]!.unit;
      value = withQty.reduce((s, p) => s + p.value!, 0);
    } else if (units.size > 1 && withQty.every((p) => p.grams !== null)) {
      unit = 'g';
      value = withQty.reduce((s, p) => s + p.grams!, 0);
    } else if (units.size > 1) {
      // Unités incompatibles sans poids : l'unité la plus fréquente.
      const counts = [...units].map((u) => [u, withQty.filter((p) => p.unit === u).length] as const).sort((a, b) => b[1] - a[1]);
      unit = counts[0]![0];
      value = withQty.filter((p) => p.unit === unit).reduce((s, p) => s + p.value!, 0);
    }
    const pq = practical(unit, value);
    items.push({ key: acc.key, label: acc.label.slice(0, 120), quantity: pq.quantity, unit: pq.unit, aisle: acc.aisle, from_recipes: [...acc.from].sort((a, b) => a - b) });
  }
  const order = aisleOrder.length === AISLES.length ? aisleOrder : AISLES.map((a) => a.key);
  return items.sort((a, b) => order.indexOf(a.aisle) - order.indexOf(b.aisle) || a.label.localeCompare(b.label, 'fr'));
}

// ───────────── Session de préparation ─────────────

const LONG_STEP = /enfourn|au four|prechauff|mijot|autocuiseur|mijoteuse|cocotte-minute|laisser cuire|faire cuire|cuire (?:a couvert|doucement)|(?:\b[2-9]\d|\d{3})\s?min|\b\d+\s?h(?:eures?)?\b/;
const APPLIANCE_ORDER: Appliance[] = ['oven', 'slow_cooker', 'pressure_cooker', 'rice_cooker', 'hob', 'steamer', 'food_processor', 'air_fryer', 'grill', 'microwave', 'blender'];

export interface SessionRecipe {
  id: number;
  steps: string[];
  appliances: Appliance[];
  cook_minutes: number | null;
}

/**
 * Ordre proposé (règles) : on lance d'abord les cuissons longues (four, mijotage) de chaque recette, puis les recettes
 * courtes regroupées par appareil, puis la suite des recettes longues. Le texte des étapes n'est jamais modifié.
 */
export function sessionSteps(recipes: SessionRecipe[]): Array<{ recipe_id: number; text: string }> {
  const info = recipes.map((r) => {
    const idx = r.steps.findIndex((s) => LONG_STEP.test(foldText(s)));
    const primary = APPLIANCE_ORDER.findIndex((a) => r.appliances.includes(a));
    return { r, longIdx: idx, primary: primary === -1 ? APPLIANCE_ORDER.length : primary };
  });
  const long = info
    .filter((x) => x.longIdx !== -1)
    .sort((a, b) => a.primary - b.primary || (b.r.cook_minutes ?? 0) - (a.r.cook_minutes ?? 0) || a.r.id - b.r.id);
  const short = info.filter((x) => x.longIdx === -1).sort((a, b) => a.primary - b.primary || a.r.id - b.r.id);
  const out: Array<{ recipe_id: number; text: string }> = [];
  for (const x of long) for (const s of x.r.steps.slice(0, x.longIdx + 1)) out.push({ recipe_id: x.r.id, text: s });
  for (const x of short) for (const s of x.r.steps) out.push({ recipe_id: x.r.id, text: s });
  for (const x of long) for (const s of x.r.steps.slice(x.longIdx + 1)) out.push({ recipe_id: x.r.id, text: s });
  return out;
}
