import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExerciseMeta } from '../../../shared/types';
import { SEED_DIR } from '../paths';

export const EXERCISE_LABELS_FILE = join(SEED_DIR, 'exercise-labels.json');

/** Libellés français des clés free-exercise-db (muscles, matériel, catégories, niveaux, force, mécanique). */
export interface ExerciseLabels {
  muscles: Record<string, string>;
  equipment: Record<string, string>;
  categories: Record<string, string>;
  levels: Record<string, string>;
  force: Record<string, string>;
  mechanic: Record<string, string>;
}

let cached: ExerciseLabels | null = null;

/** Libellés (lus une fois depuis exercise-labels.json). */
export function exerciseLabels(): ExerciseLabels {
  if (!cached) cached = JSON.parse(readFileSync(EXERCISE_LABELS_FILE, 'utf8')) as ExerciseLabels;
  return cached;
}

const toList = (m: Record<string, string>) =>
  Object.entries(m)
    .map(([key, label]) => ({ key, label }))
    .sort((a, b) => a.label.localeCompare(b.label, 'fr'));

/** GET /api/exercises/meta : listes triées par libellé. */
export function exerciseMeta(): ExerciseMeta {
  const l = exerciseLabels();
  return { muscles: toList(l.muscles), equipment: toList(l.equipment), categories: toList(l.categories) };
}

/** Texte indexé pour les muscles : libellés français et clés (principaux puis secondaires). */
export function musclesSearchText(primary: string[], secondary: string[]): string {
  const m = exerciseLabels().muscles;
  const parts = new Set<string>();
  for (const k of [...primary, ...secondary]) {
    parts.add(m[k] ?? k);
    parts.add(k);
  }
  return [...parts].join(' ');
}
