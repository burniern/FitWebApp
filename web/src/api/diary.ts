import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  DiaryDay,
  DiaryEntry,
  DiaryEntryInput,
  DiaryEntryUpdate,
  Meal,
  MealFavorite,
  MealFavoriteInput,
  WaterEntry,
} from '@shared/types';
import { api } from './client';
import { foodKeys } from './foods';
import { queryKeys } from './hooks';

export const diaryKeys = {
  all: ['diary'] as const,
  day: (date: string) => ['diary', date] as const,
  mealFavorites: ['meal-favorites'] as const,
};

export function useDiaryDay(date: string) {
  return useQuery<DiaryDay>({
    queryKey: diaryKeys.day(date),
    queryFn: () => api<DiaryDay>('GET', `/api/diary/${date}`),
  });
}

/** Après toute modification du journal : jour(s), tableau de bord, historiques, aliments récents. */
export function invalidateDiary(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: diaryKeys.all });
  void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
  void qc.invalidateQueries({ queryKey: foodKeys.recent });
}

export function useAddEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DiaryEntryInput) => api<DiaryEntry>('POST', '/api/diary/entries', input),
    onSuccess: () => invalidateDiary(qc),
  });
}

export function useAddEntries() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entries: DiaryEntryInput[]) => api<DiaryEntry[]>('POST', '/api/diary/entries/batch', { entries }),
    onSuccess: () => invalidateDiary(qc),
  });
}

export function useUpdateEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: DiaryEntryUpdate }) =>
      api<DiaryEntry>('PUT', `/api/diary/entries/${id}`, patch),
    onSuccess: () => invalidateDiary(qc),
  });
}

export function useDeleteEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/diary/entries/${id}`),
    onSuccess: () => invalidateDiary(qc),
  });
}

export function useAddWater() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { date: string; ml: number }) => api<WaterEntry>('POST', '/api/diary/water', input),
    onSuccess: () => invalidateDiary(qc),
  });
}

export function useDeleteWater() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/diary/water/${id}`),
    onSuccess: () => invalidateDiary(qc),
  });
}

// ───────────── Repas favoris ─────────────

export function useMealFavoriteList() {
  return useQuery<MealFavorite[]>({
    queryKey: diaryKeys.mealFavorites,
    queryFn: () => api<MealFavorite[]>('GET', '/api/meal-favorites'),
  });
}

export function useCreateMealFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: MealFavoriteInput) => api<MealFavorite>('POST', '/api/meal-favorites', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: diaryKeys.mealFavorites }),
  });
}

export function useLogMealFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, date, meal }: { id: number; date: string; meal: Meal }) =>
      api<DiaryEntry[]>('POST', `/api/meal-favorites/${id}/log`, { date, meal }),
    onSuccess: () => invalidateDiary(qc),
  });
}
