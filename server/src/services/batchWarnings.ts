/**
 * Avertissements d'un plan de batch cooking (phase 14) : modèles français + conversion en codes avec paramètres.
 *
 * Les avertissements restent enregistrés en français dans `batch_plans.warnings` (plans existants compris) ; ils sont
 * produits uniquement par `batchWarningText` à partir des modèles ci-dessous, et `parseBatchWarning` retrouve la clé
 * et les paramètres de chaque texte pour l'API (`BatchPlan.warning_codes`). Le client les traduit (espace `server`,
 * `batch.warnings.<clé>`) et formate les grammes et les kcal selon les unités de l'utilisateur. Un texte inconnu
 * (ancien plan) devient la clé `text`, affichée telle quelle.
 */
import type { BatchRejectReason, BatchWarning, BatchWarningKey, Meal } from '../../../shared/types';
import { MEALS } from '../../../shared/types';
import type { MealGroup } from './batchData';

type Params = Record<string, string | number>;

/** Modèles français (`{nom}` = paramètre). Toute modification doit garder l'aller-retour texte → code (testé). */
export const BATCH_WARNING_TEMPLATES: Readonly<Record<Exclude<BatchWarningKey, 'text'>, string>> = {
  default_targets: 'Profil incomplet : objectifs par défaut utilisés (2000 kcal, 100 g de protéines par jour).',
  recipes_needed: '{minimum} recettes sont nécessaires pour les repas choisis (au lieu de {requested}).',
  session_too_long: 'Temps de préparation total supérieur à {minutes} min.',
  no_recipe_for_group: 'Aucune recette convenable trouvée pour {group}.',
  few_recipes_for_group: 'Seulement {count} recette(s) trouvée(s) pour {group}.',
  no_other_recipe: 'Aucune autre recette trouvée pour {group}.',
  partial_nutrition: 'Nutrition partielle pour « {title} » : {percent} % des ingrédients reliés à la base suisse.',
  estimated_weights: 'Poids estimés (pièces, cuillères) pour {titles}.',
  site_kcal_gap:
    'Écart de plus de 25 % avec la valeur publiée par le site pour « {title} » (site : {site_kcal} kcal, calcul : {kcal} kcal par portion).',
  portion_clamped: 'Portion bornée à {grams} g pour « {title} » ({meal}) : {kcal} kcal au lieu de {target} kcal.',
  rejected: '{count} recette(s) écartée(s) : {reasons}.',
};

/** Groupes de repas tels qu'écrits dans les avertissements français. */
export const GROUP_LABEL: Readonly<Record<MealGroup, string>> = {
  breakfast: 'le petit-déjeuner',
  main: 'le dîner et le souper',
  snack: 'les collations',
};
const MEAL_LABEL = Object.fromEntries(MEALS.map((m) => [m.key, m.label])) as Record<Meal, string>;

/** Régimes et appareils (libellés français des raisons de rejet). */
export const DIET_LABEL: Readonly<Record<string, string>> = {
  vegetarian: 'végétarien',
  vegan: 'végétalien',
  gluten_free: 'sans gluten',
  lactose_free: 'sans lactose',
  pork_free: 'sans porc',
};

/** Raisons de rejet regroupées (texte français → code). */
const REASONS: ReadonlyArray<[RegExp, BatchRejectReason, (m: RegExpExecArray) => Params]> = [
  [/^ne se conserve pas$/, 'not_storable', () => ({})],
  [/^non compatible (.+)$/, 'diet', (m) => ({ diet: keyOf(DIET_LABEL, m[1]!) ?? m[1]! })],
  [/^contient « (.+) »$/, 'contains', (m) => ({ term: m[1]! })],
  [/^trop longue$/, 'too_long', () => ({})],
  [/^appareil manquant$/, 'missing_appliance', () => ({})],
  [/^nutrition trop incertaine$/, 'uncertain_nutrition', () => ({})],
  [/^valeur énergétique inconnue$/, 'unknown_energy', () => ({})],
];

const keyOf = (labels: Readonly<Record<string, string>>, label: string): string | undefined =>
  Object.entries(labels).find(([, l]) => l === label)?.[0];

const fill = (template: string, params: Params) =>
  template.replace(/\{(\w+)\}/g, (m, name: string) => (name in params ? String(params[name]) : m));

/**
 * Texte français d'un avertissement. Paramètres : `group` (clé MealGroup) et `meal` (clé Meal) sont écrits en toutes
 * lettres ; `titles` (liste) devient « A », « B ».
 */
export function batchWarningText(key: Exclude<BatchWarningKey, 'text'>, params: Params = {}, titles?: string[]): string {
  const p: Params = { ...params };
  if (typeof p.group === 'string') p.group = GROUP_LABEL[p.group as MealGroup] ?? p.group;
  if (typeof p.meal === 'string') p.meal = MEAL_LABEL[p.meal as Meal] ?? p.meal;
  if (titles) p.titles = titles.map((t) => `« ${t} »`).join(', ');
  return fill(BATCH_WARNING_TEMPLATES[key], p);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const PARSERS = (Object.entries(BATCH_WARNING_TEMPLATES) as Array<[Exclude<BatchWarningKey, 'text'>, string]>).map(
  ([key, template]) => {
    const names: string[] = [];
    const source = escape(template).replace(/\\\{(\w+)\\\}/g, (_m, name: string) => {
      names.push(name);
      return '(.+?)';
    });
    return { key, names, re: new RegExp(`^${source}$`) };
  },
);

const NUMERIC = new Set(['minimum', 'requested', 'minutes', 'count', 'percent', 'site_kcal', 'kcal', 'grams', 'target']);

/** Code + paramètres d'un avertissement français (clé `text` si le texte ne correspond à aucun modèle). */
export function parseBatchWarning(text: string): BatchWarning {
  for (const { key, names, re } of PARSERS) {
    const m = re.exec(text);
    if (!m) continue;
    const params: Params = {};
    const out: BatchWarning = { key, params, text };
    names.forEach((name, i) => {
      const raw = m[i + 1]!;
      if (name === 'group') params.group = keyOf(GROUP_LABEL, raw) ?? raw;
      else if (name === 'meal') params.meal = keyOf(MEAL_LABEL, raw) ?? raw;
      else if (name === 'titles') out.titles = [...raw.matchAll(/« (.+?) »/g)].map((x) => x[1]!);
      else if (name === 'reasons') out.reasons = parseReasons(raw);
      else params[name] = NUMERIC.has(name) && /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw;
    });
    return out;
  }
  return { key: 'text', params: {}, text };
}

/** « trop longue (2), contient « porc » (1) » → [{ key: 'too_long', count: 2 }, { key: 'contains', count: 1, … }]. */
function parseReasons(raw: string): NonNullable<BatchWarning['reasons']> {
  const out: NonNullable<BatchWarning['reasons']> = [];
  for (const m of raw.matchAll(/(.+?) \((\d+)\)(?:, |$)/g)) {
    const label = m[1]!;
    const count = Number(m[2]);
    const hit = REASONS.map(([re, key, params]) => {
      const r = re.exec(label);
      return r ? { key, count, params: params(r) } : null;
    }).find(Boolean);
    out.push(hit ?? { key: 'text', count, params: { text: label } });
  }
  return out;
}
