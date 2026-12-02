/**
 * Correspondance ingrédient → aliment de la base suisse, sans IA : table de synonymes embarquée (nom exact de la base),
 * puis recherche plein texte (FTS5) sur le catalogue suisse avec un score de similarité déterministe (préférence pour
 * les aliments crus/génériques). Rayon déduit de la catégorie de la base ou d'une table de mots-clés.
 */
import type { Aisle, Macros } from '../../../shared/types';
import { all, get, type Db } from '../db/index';
import { containsTerm, ingredientSynonyms, recipeRules } from './batchData';
import { foldText } from './htmlText';
import type { ParsedIngredient } from './ingredientParser';

export interface FoodMatch {
  food_id: number;
  food_name: string;
  category: string | null;
  per100: Macros;
}

export interface IngredientMatch {
  food: FoodMatch | null;
  aisle: Aisle;
  /** Assaisonnement en petite quantité (sel, poivre, épices, herbes, eau) : hors calcul de couverture. */
  negligible: boolean;
}

interface SwissRow {
  id: number;
  name: string;
  category: string | null;
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugars_g: number | null;
  sat_fat_g: number | null;
  salt_g: number | null;
}

const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'd', 'l', 'a', 'au', 'aux', 'en', 'et', 'ou', 'avec', 'pour', 'un', 'une', 'sur']);
const COOKED = /\b(cuit|cuite|cuits|cuites|grille|grillee|roti|rotie|frit|frite|frites|prepare|preparee|fait maison|sauce|au four|a la vapeur|a l'etuvee|conserve|seche|sechee|fume|fumee|pane|panee|saute|sautee|bouilli|braise|rechauffe|lyophilise|surgele|condense|en poudre)\b/;
const RAW = /\b(cru|crue|crus|crues|nature|\(moyenne\)|moyenne|sec|seche|sans peau)\b/;

const singular = (t: string) => (t.length > 3 ? t.replace(/(?:es|s|x)$/, '') : t);
export const tokens = (s: string): string[] =>
  foldText(s)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(singular);

function toMatch(r: SwissRow): FoodMatch {
  return {
    food_id: r.id,
    food_name: r.name,
    category: r.category,
    per100: {
      kcal: r.kcal,
      protein_g: r.protein_g,
      carbs_g: r.carbs_g,
      fat_g: r.fat_g,
      fiber_g: r.fiber_g,
      sugars_g: r.sugars_g,
      sat_fat_g: r.sat_fat_g,
      salt_g: r.salt_g,
    },
  };
}

const SELECT = `SELECT id, name, category, kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g FROM foods`;

/** Score de similarité (déterministe) entre un nom d'ingrédient et un aliment de la base. */
export function similarity(ingredient: string, foodName: string): number {
  const it = tokens(ingredient);
  const head = foodName.split(',')[0] ?? foodName;
  const ft = tokens(head);
  if (it.length === 0 || ft.length === 0) return 0;
  const inter = it.filter((t) => ft.includes(t)).length;
  const union = new Set([...it, ...ft]).size;
  let score = inter / union;
  if (ft[0] === it[0]) score += 0.5;
  else if (it.includes(ft[0]!)) score += 0.25;
  const folded = foldText(foodName);
  const ing = foldText(ingredient);
  if (RAW.test(folded)) score += 0.2;
  const cooked = COOKED.exec(folded);
  if (cooked && !ing.includes(cooked[1]!)) score -= 0.35;
  score -= 0.03 * (foodName.split(',').length - 1);
  score -= 0.002 * foodName.length;
  return score;
}

const cache = new WeakMap<Db, Map<string, FoodMatch | null>>();

function synonymTarget(folded: string): string | null {
  const syn = ingredientSynonyms();
  const exact = syn.get(folded);
  if (exact) return exact;
  let best: [string, string] | null = null;
  for (const [k, v] of syn) {
    if ((!best || k.length > best[0].length) && containsTerm(folded, k)) best = [k, v];
  }
  return best?.[1] ?? null;
}

function ftsCandidates(db: Db, toks: string[]): SwissRow[] {
  if (toks.length === 0) return [];
  const q = toks.slice(0, 6).map((t) => `"${t.replace(/"/g, '')}"*`).join(' ');
  return all<SwissRow>(
    db,
    `SELECT f.id, f.name, f.category, f.kcal, f.protein_g, f.carbs_g, f.fat_g, f.fiber_g, f.sugars_g, f.sat_fat_g, f.salt_g
       FROM foods_fts JOIN foods f ON f.id = foods_fts.rowid
      WHERE foods_fts MATCH ? AND f.source = 'swiss' LIMIT 60`,
    `name : ${q}`,
  );
}

/** Aliment de la base suisse pour un nom d'ingrédient (null si aucune correspondance suffisante). */
export function matchFoodName(db: Db, name: string): FoodMatch | null {
  const folded = foldText(name).trim();
  if (!folded) return null;
  let memo = cache.get(db);
  if (!memo) {
    memo = new Map();
    cache.set(db, memo);
  }
  if (memo.has(folded)) return memo.get(folded)!;
  let result: FoodMatch | null = null;
  const target = synonymTarget(folded);
  if (target) {
    const row = get<SwissRow>(db, `${SELECT} WHERE source = 'swiss' AND name = ?`, target);
    if (row) result = toMatch(row);
  }
  if (!result) {
    const toks = tokens(folded);
    let rows = ftsCandidates(db, toks);
    if (rows.length === 0 && toks.length > 1) rows = ftsCandidates(db, [toks[0]!]);
    let best: { row: SwissRow; score: number } | null = null;
    for (const row of rows) {
      const score = similarity(folded, row.name);
      if (!best || score > best.score || (score === best.score && row.id < best.row.id)) best = { row, score };
    }
    if (best && best.score >= 0.45) result = toMatch(best.row);
  }
  memo.set(folded, result);
  return result;
}

/** Rayon : catégorie de la base suisse, sinon mots-clés, sinon « autres ». */
export function aisleFor(foldedName: string, category: string | null): Aisle {
  const rules = recipeRules();
  if (category && rules.aisleByCategory[category]) return rules.aisleByCategory[category]!;
  for (const [aisle, words] of rules.aisleKeywords) {
    if (words.some((w) => containsTerm(foldedName, w))) return aisle;
  }
  return 'autres';
}

export function isSeasoning(foldedName: string): boolean {
  return recipeRules().seasonings.some((w) => containsTerm(foldedName, w));
}

/** Correspondance complète d'un ingrédient analysé. */
export function matchIngredient(db: Db, p: ParsedIngredient): IngredientMatch {
  const folded = foldText(p.name);
  if (p.equipment) return { food: null, aisle: 'autres', negligible: true };
  // Synonyme sur le nom complet d'abord (« viande hachée », « tomates concassées »), puis nom nettoyé.
  if (p.full !== folded) {
    const target = synonymTarget(p.full);
    if (target && target !== synonymTarget(folded)) {
      const row = get<SwissRow>(db, `${SELECT} WHERE source = 'swiss' AND name = ?`, target);
      if (row) return { food: toMatch(row), aisle: aisleFor(folded, row.category), negligible: false };
    }
  }
  const negligible = isSeasoning(folded) && (p.grams === null || p.grams <= 15);
  const food = negligible && !/^eau\b/.test(folded) ? null : matchFoodName(db, p.name) ?? (p.core !== folded ? matchFoodName(db, p.core) : null);
  return { food, aisle: aisleFor(folded, food?.category ?? null), negligible };
}
