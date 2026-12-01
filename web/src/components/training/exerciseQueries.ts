import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { Exercise, ExerciseMeta, ExerciseSummary } from '@shared/types';
import { api } from '../../api/client';

export const exerciseKeys = {
  meta: ['exercise-meta'] as const,
  search: (q: string, muscle: string, equipment: string) => ['exercises', 'search', q, muscle, equipment] as const,
  detail: (id: string) => ['exercises', 'detail', id] as const,
};

/** Libellés français des muscles / matériel / catégories (quasi statiques). */
export function useExerciseMeta() {
  return useQuery<ExerciseMeta>({
    queryKey: exerciseKeys.meta,
    queryFn: () => api<ExerciseMeta>('GET', '/api/exercises/meta'),
    staleTime: 24 * 3600_000,
  });
}

export interface ExerciseSearch {
  q: string;
  muscle: string;
  equipment: string;
}

export function useExerciseSearch({ q, muscle, equipment }: ExerciseSearch, enabled = true) {
  return useQuery<ExerciseSummary[]>({
    queryKey: exerciseKeys.search(q, muscle, equipment),
    queryFn: () => {
      const p = new URLSearchParams();
      if (q.trim()) p.set('q', q.trim());
      if (muscle) p.set('muscle', muscle);
      if (equipment) p.set('equipment', equipment);
      p.set('limit', '60');
      return api<ExerciseSummary[]>('GET', `/api/exercises?${p.toString()}`);
    },
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

export function useExercise(id: string | null) {
  return useQuery<Exercise>({
    queryKey: exerciseKeys.detail(id ?? ''),
    queryFn: () => api<Exercise>('GET', `/api/exercises/${encodeURIComponent(id!)}`),
    enabled: id !== null,
    staleTime: 10 * 60_000,
  });
}

/** Traduit une liste de clés en libellés français (repli : la clé). */
export function labelOf(list: ReadonlyArray<{ key: string; label: string }> | undefined, key: string): string {
  return list?.find((x) => x.key === key)?.label ?? key;
}
