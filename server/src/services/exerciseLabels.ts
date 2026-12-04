import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppLocale, ExerciseMeta } from '../../../shared/types';
import { SEED_DIR } from '../paths';

export const EXERCISE_LABELS_FILE = join(SEED_DIR, 'exercise-labels.json');

const LOCALES: readonly AppLocale[] = ['fr', 'de', 'it', 'en'];

type Translated = Readonly<Record<AppLocale, string>>;
type Group = 'muscles' | 'equipment' | 'categories' | 'levels' | 'force' | 'mechanic';

/** Fichier exercise-labels.json : clé free-exercise-db → libellé dans les quatre langues. */
type LabelsFile = Readonly<Record<Group, Readonly<Record<string, Translated>>>>;

/** Libellés des clés free-exercise-db (muscles, matériel, catégories, niveaux, force, mécanique) dans une langue. */
export interface ExerciseLabels {
  muscles: Record<string, string>;
  equipment: Record<string, string>;
  categories: Record<string, string>;
  levels: Record<string, string>;
  force: Record<string, string>;
  mechanic: Record<string, string>;
}

let cachedFile: LabelsFile | null = null;
const cached = new Map<AppLocale, ExerciseLabels>();

function labelsFile(): LabelsFile {
  cachedFile ??= JSON.parse(readFileSync(EXERCISE_LABELS_FILE, 'utf8')) as LabelsFile;
  return cachedFile;
}

/** Libellés dans la langue demandée (français par défaut ; repli sur le français si une traduction manque). */
export function exerciseLabels(lang: AppLocale = 'fr'): ExerciseLabels {
  const hit = cached.get(lang);
  if (hit) return hit;
  const file = labelsFile();
  const pick = (g: Group) =>
    Object.fromEntries(Object.entries(file[g]).map(([k, t]) => [k, t[lang] || t.fr || k])) as Record<string, string>;
  const out: ExerciseLabels = {
    muscles: pick('muscles'),
    equipment: pick('equipment'),
    categories: pick('categories'),
    levels: pick('levels'),
    force: pick('force'),
    mechanic: pick('mechanic'),
  };
  cached.set(lang, out);
  return out;
}

const toList = (m: Record<string, string>, lang: AppLocale) =>
  Object.entries(m)
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));

/** GET /api/exercises/meta : listes triées par libellé, dans la langue de l'utilisateur. */
export function exerciseMeta(lang: AppLocale = 'fr'): ExerciseMeta {
  const l = exerciseLabels(lang);
  return { muscles: toList(l.muscles, lang), equipment: toList(l.equipment, lang), categories: toList(l.categories, lang) };
}

/** Texte indexé pour les muscles : libellés dans les quatre langues et clés (principaux puis secondaires). */
export function musclesSearchText(primary: string[], secondary: string[]): string {
  const m = labelsFile().muscles;
  const parts = new Set<string>();
  for (const k of [...primary, ...secondary]) {
    for (const lang of LOCALES) parts.add(m[k]?.[lang] ?? k);
    parts.add(k);
  }
  return [...parts].join(' ');
}
