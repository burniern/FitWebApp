/**
 * Accès aux exercices pour les composants de séance : adaptateurs minces sur les hooks de `api/training`
 * (mêmes clés React Query : `['exercise-meta']`, `['exercises', 'list', filtres]`, `['exercises', 'detail', id]`),
 * pour qu'une création / traduction d'exercice soit visible partout sans requête en double.
 */
import type { ExerciseSummary } from '@shared/types';
import { metaLabel, trainingKeys, useExercise as useExerciseById, useExerciseMeta, useExerciseSearch as useExerciseSearchPages } from '../../api/training';

export { useExerciseMeta };

export const exerciseKeys = {
  meta: trainingKeys.exerciseMeta,
  detail: trainingKeys.exercise,
};

export interface ExerciseSearch {
  q: string;
  muscle: string;
  equipment: string;
}

/** Recherche du sélecteur (pages de la bibliothèque, aplaties). */
export function useExerciseSearch({ q, muscle, equipment }: ExerciseSearch, enabled = true) {
  const query = useExerciseSearchPages({ q, muscle, equipment }, enabled);
  const data: ExerciseSummary[] | undefined = query.data?.pages.flat();
  return { ...query, data };
}

export function useExercise(id: string | null) {
  return useExerciseById(id ?? undefined);
}

/** Traduit une liste de clés en libellés français (repli : la clé). */
export function labelOf(list: ReadonlyArray<{ key: string; label: string }> | undefined, key: string): string {
  return metaLabel(list, key);
}
