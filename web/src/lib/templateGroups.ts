/**
 * Supersets / circuits dans l'éditeur de modèles et de programmes (phase 20) : logique pure, testée.
 * Les opérations renvoient toujours une liste réparée (groupes consécutifs, ≥ 2 membres, séries = tours).
 */
import type { ExerciseGroup, TemplateExercise } from '@shared/types';
import { nextGroupKey, repairTemplateGroups } from '@shared/groups';

export interface GroupedList {
  exercises: TemplateExercise[];
  groups: ExerciseGroup[];
}

/** Repos par défaut d'un nouveau groupe (s). */
export const DEFAULT_GROUP_REST_S = 90;

/** Répare la liste (après déplacement, suppression, ajout). */
export const tidyTemplate = (exercises: ReadonlyArray<TemplateExercise>, groups: ReadonlyArray<ExerciseGroup>): GroupedList =>
  repairTemplateGroups(exercises, groups);

/**
 * Groupe l'exercice `i` avec le suivant : rejoint le groupe de l'un des deux (les deux groupes fusionnent), sinon
 * crée un superset dont le nombre de tours est le plus grand nombre de séries des deux.
 */
export function linkTemplateNext(exercises: ReadonlyArray<TemplateExercise>, groups: ReadonlyArray<ExerciseGroup>, i: number): GroupedList {
  const a = exercises[i];
  const b = exercises[i + 1];
  if (!a || !b) return tidyTemplate(exercises, groups);
  const list = [...groups];
  let key = a.group ?? b.group ?? null;
  if (!key) {
    key = nextGroupKey(list.map((g) => g.key));
    if (!key) return tidyTemplate(exercises, groups);
    list.push({ key, kind: 'superset', rounds: Math.min(20, Math.max(a.sets, b.sets, 1)), rest_s: Math.max(a.rest_s, b.rest_s, 0) || DEFAULT_GROUP_REST_S });
  }
  const other = a.group && b.group && a.group !== b.group ? b.group : null;
  const next = exercises.map((e, j) => (j === i || j === i + 1 || (other !== null && e.group === other) ? { ...e, group: key } : e));
  return tidyTemplate(next, other ? list.filter((g) => g.key !== other) : list);
}

/** Retire l'exercice `i` de son groupe (au milieu du groupe : les suivants sortent aussi). */
export function unlinkTemplate(exercises: ReadonlyArray<TemplateExercise>, groups: ReadonlyArray<ExerciseGroup>, i: number): GroupedList {
  const key = exercises[i]?.group;
  if (!key) return tidyTemplate(exercises, groups);
  const first = exercises.findIndex((e) => e.group === key);
  const next = exercises.map((e, j) => {
    if (e.group !== key || (j !== i && (i === first || j < i))) return e;
    const { group: _drop, ...rest } = e;
    return rest;
  });
  return tidyTemplate(next, groups);
}

/** Modifie un groupe (type, tours, repos) ; les séries des membres suivent les tours. */
export function updateTemplateGroup(
  exercises: ReadonlyArray<TemplateExercise>,
  groups: ReadonlyArray<ExerciseGroup>,
  key: string,
  patch: Partial<Omit<ExerciseGroup, 'key'>>,
): GroupedList {
  return tidyTemplate(
    exercises,
    groups.map((g) => (g.key === key ? { ...g, ...patch } : g)),
  );
}

/** Position d'un exercice dans son groupe (« A1 ») ou null. */
export function memberLabel(exercises: ReadonlyArray<TemplateExercise>, i: number): { key: string; index: number; first: boolean; last: boolean } | null {
  const key = exercises[i]?.group;
  if (!key) return null;
  const first = exercises.findIndex((e) => e.group === key);
  let last = first;
  while (exercises[last + 1]?.group === key) last++;
  return { key, index: i - first, first: i === first, last: i === last };
}
