/**
 * Phase 19 « Nutrition + » : copie de repas / journée, raccourcis des repas vides, bilan hebdomadaire, jeûne
 * intermittent, plats (Ciqual + base suisse), mémoire des corrections photo.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  DiaryCopyRequest,
  DiaryCopyResponse,
  DiaryShortcuts,
  Fast,
  FastEndRequest,
  FastingState,
  FastStartRequest,
  FastUpdateRequest,
  FoodSearchResponse,
  ISODate,
  PhotoLearnItem,
  PhotoLearnResponse,
  PhotoMemoryEntry,
  ReviewSettings,
  WeeklyReview,
} from '@shared/types';
import { api } from './client';
import { invalidateDiary } from './diary';

export const nutritionPlusKeys = {
  shortcuts: (date: ISODate) => ['diary', 'shortcuts', date] as const,
  review: (start: ISODate | null) => ['review', 'week', start ?? 'default'] as const,
  reviewAll: ['review'] as const,
  reviewSettings: ['review-settings'] as const,
  fasts: ['fasts'] as const,
  dishes: (q: string) => ['foods', 'dishes', q] as const,
  photoMemory: ['photo-memory'] as const,
};

// ───────────── Copie et raccourcis ─────────────

export function useCopyDiary() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: DiaryCopyRequest) => api<DiaryCopyResponse>('POST', '/api/diary/copy', req),
    onSuccess: () => {
      invalidateDiary(qc);
      void qc.invalidateQueries({ queryKey: nutritionPlusKeys.reviewAll });
    },
  });
}

/** Raccourcis des repas vides (« comme hier », repas habituel) ; clé sous `['diary', …]` : invalidée avec le journal. */
export function useMealShortcuts(date: ISODate, enabled = true) {
  return useQuery<DiaryShortcuts>({
    queryKey: nutritionPlusKeys.shortcuts(date),
    queryFn: () => api<DiaryShortcuts>('GET', `/api/diary/${date}/shortcuts`),
    enabled,
    staleTime: 60_000,
  });
}

// ───────────── Bilan hebdomadaire ─────────────

export function useWeeklyReview(start: ISODate | null) {
  return useQuery<WeeklyReview>({
    queryKey: nutritionPlusKeys.review(start),
    queryFn: () => api<WeeklyReview>('GET', `/api/review/week${start ? `?start=${encodeURIComponent(start)}` : ''}`),
    placeholderData: keepPreviousData,
  });
}

export function useReviewSettings() {
  return useQuery<ReviewSettings>({
    queryKey: nutritionPlusKeys.reviewSettings,
    queryFn: () => api<ReviewSettings>('GET', '/api/review/settings'),
  });
}

export function useSaveReviewSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (s: ReviewSettings) => api<ReviewSettings>('PUT', '/api/review/settings', s),
    onSuccess: (s) => qc.setQueryData(nutritionPlusKeys.reviewSettings, s),
  });
}

// ───────────── Jeûne intermittent ─────────────

export function useFasting(enabled = true) {
  return useQuery<FastingState>({
    queryKey: nutritionPlusKeys.fasts,
    queryFn: () => api<FastingState>('GET', '/api/fasts'),
    enabled,
  });
}

function useFastMutation<V>(fn: (v: V) => Promise<Fast | void>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => void qc.invalidateQueries({ queryKey: nutritionPlusKeys.fasts }),
  });
}

export const startFastRequest = (req: FastStartRequest) => api<Fast>('POST', '/api/fasts', req);
export const endFastRequest = (id: number, req: FastEndRequest = {}) => api<Fast>('POST', `/api/fasts/${id}/end`, req);

export function useStartFast() {
  return useFastMutation(startFastRequest);
}

export function useEndFast() {
  return useFastMutation(({ id, ended_at }: { id: number; ended_at?: string }) => endFastRequest(id, ended_at ? { ended_at } : {}));
}

export function useUpdateFast() {
  return useFastMutation(({ id, patch }: { id: number; patch: FastUpdateRequest }) => api<Fast>('PUT', `/api/fasts/${id}`, patch));
}

export function useDeleteFast() {
  return useFastMutation((id: number) => api<void>('DELETE', `/api/fasts/${id}`));
}

// ───────────── Plats (restaurant) ─────────────

export function useDishes(q: string, enabled = true) {
  const query = q.trim();
  return useQuery<FoodSearchResponse>({
    queryKey: nutritionPlusKeys.dishes(query),
    queryFn: ({ signal }) =>
      api<FoodSearchResponse>('GET', `/api/foods/dishes?limit=40${query ? `&q=${encodeURIComponent(query)}` : ''}`, undefined, { signal }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

// ───────────── Mémoire des corrections photo ─────────────

export function usePhotoMemory() {
  return useQuery<PhotoMemoryEntry[]>({
    queryKey: nutritionPlusKeys.photoMemory,
    queryFn: () => api<PhotoMemoryEntry[]>('GET', '/api/photo-memory'),
  });
}

export function useLearnPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (items: PhotoLearnItem[]) => api<PhotoLearnResponse>('POST', '/api/photo-memory/learn', { items }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: nutritionPlusKeys.photoMemory }),
  });
}

export function useDeletePhotoMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number | 'all') => api<void>('DELETE', id === 'all' ? '/api/photo-memory' : `/api/photo-memory/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: nutritionPlusKeys.photoMemory }),
  });
}
