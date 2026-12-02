/**
 * Lecture des données structurées schema.org `Recipe` d'une page (JSON-LD ; repli microdonnées pour les sites qui ne
 * publient la recette qu'en microdonnées, p. ex. Swissmilk). Tout est converti en texte brut borné : aucune balise
 * ni entité n'est conservée. Rejet si le nom, au moins 2 ingrédients ou au moins 1 étape manquent.
 */
import { plainText } from './htmlText';
import { extractMicrodataRecipes } from './recipeMicrodata';

export const MAX_TITLE = 200;
export const MAX_INGREDIENT = 300;
export const MAX_INGREDIENTS = 80;
export const MAX_STEP = 2000;
export const MAX_STEPS = 60;
const MAX_URL = 2048;

export interface ExtractedRecipe {
  title: string;
  ingredients: string[];
  steps: string[];
  servings: number | null;
  prepMinutes: number | null;
  cookMinutes: number | null;
  totalMinutes: number | null;
  /** URL https absolue de l'image publiée (jamais servie telle quelle au navigateur). */
  imageUrl: string | null;
  /** Énergie publiée par portion (kcal), si présente. */
  siteKcalPerServing: number | null;
  format: 'json-ld' | 'microdata';
}

type Json = unknown;
type Obj = Record<string, Json>;
const isObj = (v: Json): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Blocs `<script type="application/ld+json">` (contenu brut). */
export function jsonLdBlocks(html: string): string[] {
  const out: string[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (/\btype\s*=\s*["']?application\/ld\+json/i.test(m[1]!)) out.push(m[2]!);
    if (out.length >= 50) break;
  }
  return out;
}

/** JSON.parse tolérant : commentaires HTML/CDATA et caractères de contrôle bruts retirés en second essai. */
export function parseJsonLoose(text: string): Json | undefined {
  const t = text.trim();
  try {
    return JSON.parse(t) as Json;
  } catch {
    const cleaned = t
      .replace(/^\s*<!--/, '')
      .replace(/-->\s*$/, '')
      .replace(/^\s*\/\/\s*<!\[CDATA\[/, '')
      .replace(/\/\/\s*\]\]>\s*$/, '')
      .replace(/[\u0000-\u001f]+/g, ' ');
    try {
      return JSON.parse(cleaned) as Json;
    } catch {
      return undefined;
    }
  }
}

function hasRecipeType(node: Obj): boolean {
  const t = node['@type'];
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) => typeof x === 'string' && /(^|[/:])Recipe$/i.test(x.trim()));
}

/** Parcourt tableaux, @graph, mainEntity, mainEntityOfPage, itemListElement à la recherche de nœuds Recipe. */
export function findRecipeNodes(root: Json, depth = 0, out: Obj[] = []): Obj[] {
  if (depth > 8 || out.length > 20) return out;
  if (Array.isArray(root)) {
    for (const x of root.slice(0, 200)) findRecipeNodes(x, depth + 1, out);
    return out;
  }
  if (!isObj(root)) return out;
  if (hasRecipeType(root)) out.push(root);
  for (const key of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'hasPart']) {
    if (key in root) findRecipeNodes(root[key], depth + 1, out);
  }
  return out;
}

/** Durée ISO 8601 (« PT1H30M », « P0DT2H », « PT0.5H ») ou nombre de minutes → minutes (0..10080), sinon null. */
export function parseDuration(v: Json): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 && v <= 10080 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const s = v.trim().toUpperCase();
  if (/^\d+$/.test(s)) return parseDuration(Number(s));
  const m = /^P(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/.exec(s);
  if (!m || s === 'P' || s === 'PT') return null;
  const n = (x: string | undefined) => (x ? Number(x.replace(',', '.')) : 0);
  const minutes = n(m[1]) * 1440 + n(m[2]) * 60 + n(m[3]) + n(m[4]) / 60;
  return Number.isFinite(minutes) && minutes <= 10080 ? Math.round(minutes) : null;
}

/** Portions : premier entier plausible (1..100) d'un nombre, d'un texte ou d'un tableau. */
export function parseYield(v: Json): number | null {
  if (Array.isArray(v)) {
    for (const x of v) {
      const n = parseYield(x);
      if (n !== null) return n;
    }
    return null;
  }
  if (typeof v === 'number') return Number.isFinite(v) && v >= 1 && v <= 100 ? Math.round(v * 10) / 10 : null;
  if (typeof v !== 'string') return null;
  const m = /(\d+(?:[.,]\d+)?)/.exec(v);
  if (!m) return null;
  return parseYield(Number(m[1]!.replace(',', '.')));
}

/** Image : chaîne, ImageObject (url/contentUrl), ou tableau → première URL https absolue. */
export function parseImage(v: Json, base: string): string | null {
  const candidates: string[] = [];
  const collect = (x: Json, depth: number) => {
    if (depth > 3 || candidates.length > 20) return;
    if (typeof x === 'string') candidates.push(x);
    else if (Array.isArray(x)) x.forEach((y) => collect(y, depth + 1));
    else if (isObj(x)) {
      collect(x.url, depth + 1);
      collect(x.contentUrl, depth + 1);
    }
  };
  collect(v, 0);
  for (const c of candidates) {
    const s = c.trim();
    if (!s || s.length > MAX_URL) continue;
    try {
      const u = new URL(s, base);
      if (u.protocol === 'https:' && !u.username && !u.password) return u.toString();
    } catch {
      /* URL invalide ignorée */
    }
  }
  return null;
}

/** Énergie publiée : « 246 calories », « 154 kcal », « 111 », « 1708 kJ » → kcal. */
export function parseCalories(v: Json): number | null {
  const raw = typeof v === 'number' ? String(v) : typeof v === 'string' ? v : null;
  if (raw === null) return null;
  const m = /(\d+(?:[.,]\d+)?)\s*(kj|kcal|cal|calories)?/i.exec(raw);
  if (!m) return null;
  let n = Number(m[1]!.replace(',', '.'));
  if (m[2]?.toLowerCase() === 'kj') n /= 4.184;
  return Number.isFinite(n) && n > 0 && n < 5000 ? Math.round(n) : null;
}

/** Étapes : chaîne (lignes), tableau, HowToStep (text/name), HowToSection/HowToDirection (itemListElement). */
export function flattenInstructions(v: Json, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || out.length >= MAX_STEPS) return out;
  if (typeof v === 'string') {
    // Une chaîne unique peut contenir plusieurs étapes séparées par des retours ou des balises de bloc.
    const parts = v
      .split(/\r?\n|<\/?(?:p|li|br|div|ol|ul)\b[^>]*>/i)
      .map((p) => stripImperial(plainText(p, MAX_STEP)))
      .filter((p) => p.length > 0);
    for (const p of parts) if (out.length < MAX_STEPS) out.push(p);
    return out;
  }
  if (Array.isArray(v)) {
    for (const x of v) flattenInstructions(x, out, depth + 1);
    return out;
  }
  if (!isObj(v)) return out;
  if ('itemListElement' in v) return flattenInstructions(v.itemListElement, out, depth + 1);
  const text = typeof v.text === 'string' ? v.text : typeof v.name === 'string' ? v.name : typeof v.description === 'string' ? v.description : null;
  if (text !== null) flattenInstructions(text, out, depth + 1);
  return out;
}

/**
 * Équivalences impériales publiées entre parenthèses à côté d'une valeur métrique (Ricardo : « 375 g (3/4 lb) »,
 * « 250 ml (1 tasse) », « 180 °C (350 °F) ») : retirées, l'application n'affiche que le système métrique.
 */
export function stripImperial(s: string): string {
  return s
    .replace(/\s*\(\s*[\d\s/.,½¼¾⅓⅔⅛-]+\s*(?:lb|lbs|livres?|oz|onces?|tasses?|cups?|pintes?|°\s*F)\s*\)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function ingredientList(v: Json): string[] {
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? [v] : [];
  const out: string[] = [];
  for (const x of arr) {
    const s = typeof x === 'string' ? x : isObj(x) && typeof x.name === 'string' ? x.name : null;
    if (s === null) continue;
    const t = stripImperial(plainText(s, MAX_INGREDIENT));
    if (t) out.push(t);
    if (out.length >= MAX_INGREDIENTS) break;
  }
  return out;
}

/** Normalise un nœud Recipe (JSON-LD ou microdonnées converties) ; null s'il est incomplet. */
export function normalizeRecipeNode(node: Obj, pageUrl: string, format: ExtractedRecipe['format']): ExtractedRecipe | null {
  // Suffixe publicitaire ajouté par certains sites au nom publié (Marmiton : « … : la meilleure recette »).
  const title = plainText(node.name ?? node.headline, MAX_TITLE).replace(/\s*[:\-–—|]\s*la meilleure recette\s*$/i, '').trim();
  const ingredients = ingredientList(node.recipeIngredient ?? node.ingredients);
  const steps = flattenInstructions(node.recipeInstructions ?? null);
  if (!title || ingredients.length < 2 || steps.length < 1) return null;
  const nutrition = isObj(node.nutrition) ? node.nutrition : null;
  const prep = parseDuration(node.prepTime);
  const cook = parseDuration(node.cookTime);
  let total = parseDuration(node.totalTime);
  if (total === null && (prep !== null || cook !== null)) total = (prep ?? 0) + (cook ?? 0);
  return {
    title,
    ingredients,
    steps,
    servings: parseYield(node.recipeYield ?? node.yield),
    prepMinutes: prep,
    cookMinutes: cook,
    totalMinutes: total,
    imageUrl: parseImage(node.image ?? node.thumbnailUrl, pageUrl),
    siteKcalPerServing: nutrition ? parseCalories(nutrition.calories) : null,
    format,
  };
}

/**
 * Recette structurée de la page : JSON-LD d'abord (le nœud Recipe le plus complet), puis microdonnées.
 * null si aucune recette exploitable.
 */
export function extractRecipe(html: string, pageUrl: string): ExtractedRecipe | null {
  const found: ExtractedRecipe[] = [];
  for (const block of jsonLdBlocks(html)) {
    const data = parseJsonLoose(block);
    if (data === undefined) continue;
    for (const node of findRecipeNodes(data)) {
      const r = normalizeRecipeNode(node, pageUrl, 'json-ld');
      if (r) found.push(r);
    }
  }
  if (found.length === 0) {
    for (const node of extractMicrodataRecipes(html)) {
      const r = normalizeRecipeNode(node, pageUrl, 'microdata');
      if (r) found.push(r);
    }
  }
  if (found.length === 0) return null;
  return found.reduce((best, r) => (r.ingredients.length + r.steps.length > best.ingredients.length + best.steps.length ? r : best));
}
