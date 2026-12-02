/**
 * Données embarquées du batch cooking (server/src/seed/*.json), chargées une fois et mises en cache.
 * Toutes les clés sont repliées (minuscules sans accents) au chargement.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Aisle, Appliance, DietTag } from '../../../shared/types';
import { SEED_DIR } from '../paths';
import { foldText } from './htmlText';

export type MealGroup = 'breakfast' | 'main' | 'snack';

export interface Vocabulary {
  groups: Record<MealGroup, { any: string[]; vegetarian: string[] }>;
  batchKeywords: string[];
}

export interface UnitWeight {
  key: string;
  grams: number;
}

export interface DietRule {
  forbidden: string[];
  except: string[];
}

export interface RecipeRules {
  diet: Record<DietTag, DietRule>;
  aisleByCategory: Record<string, Aisle>;
  aisleKeywords: Array<[Aisle, string[]]>;
  notStorableTitle: string[];
  notStorableSteps: RegExp[];
  seasonings: string[];
  breakfastTitle: string[];
  snackTitle: string[];
}

const readJson = <T>(file: string): T => JSON.parse(readFileSync(join(SEED_DIR, file), 'utf8')) as T;

let synonyms: Map<string, string> | null = null;
/** Synonymes : nom courant replié → nom exact de la base suisse. */
export function ingredientSynonyms(): Map<string, string> {
  if (!synonyms) {
    const raw = readJson<{ synonyms: Record<string, string> }>('ingredient-synonyms.json');
    synonyms = new Map(Object.entries(raw.synonyms).map(([k, v]) => [foldText(k), v]));
  }
  return synonyms;
}

let weights: UnitWeight[] | null = null;
/** Poids unitaires, clés les plus longues d'abord. */
export function unitWeights(): UnitWeight[] {
  if (!weights) {
    const raw = readJson<{ items: Array<{ keys: string[]; grams: number }> }>('unit-weights.json');
    weights = raw.items
      .flatMap((it) => it.keys.map((k) => ({ key: foldText(k), grams: it.grams })))
      .sort((a, b) => b.key.length - a.key.length);
  }
  return weights;
}

let vocabulary: Vocabulary | null = null;
export function batchVocabulary(): Vocabulary {
  if (!vocabulary) {
    const raw = readJson<Record<MealGroup, { any: string[]; vegetarian: string[] }> & { batch_keywords: string[] }>(
      'batch-vocabulary.json',
    );
    vocabulary = {
      groups: { breakfast: raw.breakfast, main: raw.main, snack: raw.snack },
      batchKeywords: raw.batch_keywords.map(foldText),
    };
  }
  return vocabulary;
}

let appliances: Array<[Appliance, RegExp[]]> | null = null;
export function applianceKeywords(): Array<[Appliance, RegExp[]]> {
  if (!appliances) {
    const raw = readJson<Record<string, unknown>>('appliance-keywords.json');
    appliances = Object.entries(raw)
      .filter(([k]) => !k.startsWith('_'))
      .map(([k, v]) => [k as Appliance, (v as string[]).map((p) => new RegExp(p, 'i'))]);
  }
  return appliances;
}

let rules: RecipeRules | null = null;
export function recipeRules(): RecipeRules {
  if (!rules) {
    const raw = readJson<{
      diet: Record<DietTag, DietRule>;
      aisle_by_category: Record<string, Aisle>;
      aisle_keywords: Record<Aisle, string[]>;
      not_storable_title: string[];
      not_storable_steps: string[];
      seasonings: string[];
      breakfast_title: string[];
      snack_title: string[];
    }>('recipe-rules.json');
    const diet = {} as Record<DietTag, DietRule>;
    for (const [tag, r] of Object.entries(raw.diet) as Array<[DietTag, DietRule]>) {
      diet[tag] = { forbidden: r.forbidden.map(foldText), except: r.except.map(foldText) };
    }
    // « @vegetarian » : inclut les mots interdits d'un autre régime.
    for (const r of Object.values(diet)) {
      r.forbidden = r.forbidden.flatMap((w) => (w.startsWith('@') ? (diet[w.slice(1) as DietTag]?.forbidden ?? []) : [w]));
    }
    rules = {
      diet,
      aisleByCategory: raw.aisle_by_category,
      aisleKeywords: (Object.entries(raw.aisle_keywords) as Array<[Aisle, string[]]>).map(([a, ws]) => [a, ws.map(foldText)]),
      notStorableTitle: raw.not_storable_title.map(foldText),
      notStorableSteps: raw.not_storable_steps.map((p) => new RegExp(p, 'i')),
      seasonings: raw.seasonings.map(foldText),
      breakfastTitle: raw.breakfast_title.map(foldText),
      snackTitle: raw.snack_title.map(foldText),
    };
  }
  return rules;
}

/** Le texte replié contient-il le mot/l'expression (début de mot, pluriel en s/x toléré) ? */
export function containsTerm(foldedText: string, term: string): boolean {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${esc}(s|x|es)?($|[^a-z0-9])`).test(foldedText);
}
