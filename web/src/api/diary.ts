import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  Dashboard,
  DiaryDay,
  DiaryEntry,
  DiaryEntryInput,
  DiaryEntryUpdate,
  DiarySummaryDay,
  ISODate,
  MealKey,
  MealFavorite,
  MealFavoriteInput,
  WaterEntry,
} from '@shared/types';
import { api } from './client';
import { foodKeys } from './foods';
import { queryKeys } from './hooks';

/**
 * Clés React Query du journal :
 * - `['diary', date]` : journal d'un jour ;
 * - `['diary', 'summary', from, to]` : historique (invalidé avec le journal) ;
 * - `['meal-favorites']` : repas favoris.
 * Le tableau de bord (`['dashboard', date]`, voir api/dashboard.ts) dépend aussi du journal.
 */
export const diaryKeys = {
  all: queryKeys.diary,
  day: (date: ISODate) => ['diary', date] as const,
  summary: (from: ISODate, to: ISODate) => ['diary', 'summary', from, to] as const,
  mealFavorites: ['meal-favorites'] as const,
};

/** Clé du tableau de bord d'un jour (définie ici pour éviter une dépendance circulaire avec api/dashboard.ts). */
export const dashboardDayKey = (date: ISODate) => [...queryKeys.dashboard, date] as const;

export function useDiaryDay(date: ISODate) {
  return useQuery<DiaryDay>({
    queryKey: diaryKeys.day(date),
    queryFn: () => api<DiaryDay>('GET', `/api/diary/${date}`),
  });
}

/** Totaux par jour (le serveur ne renvoie que les jours ayant des saisies). */
export function useDiarySummary(from: ISODate, to: ISODate) {
  return useQuery<DiarySummaryDay[]>({
    queryKey: diaryKeys.summary(from, to),
    queryFn: () =>
      api<DiarySummaryDay[]>('GET', `/api/diary/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    placeholderData: keepPreviousData,
  });
}

/** Après toute modification du journal : jour(s), historiques, tableau de bord, aliments récents. */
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

// ───────────── Eau (mises à jour optimistes) ─────────────

/** Ajoute `delta` ml d'eau aux caches du jour (tableau de bord et journal), si présents. */
function patchWater(qc: QueryClient, date: ISODate, delta: number, entry?: WaterEntry, removeId?: number) {
  qc.setQueryData<Dashboard>(dashboardDayKey(date), (d) =>
    d ? { ...d, totals: { ...d.totals, water_ml: Math.max(0, d.totals.water_ml + delta) } } : d,
  );
  qc.setQueryData<DiaryDay>(diaryKeys.day(date), (d) => {
    if (!d || !Array.isArray(d.water)) return d;
    let water = d.water;
    if (entry) water = [...water, entry];
    if (removeId !== undefined) water = water.filter((w) => w.id !== removeId);
    return { ...d, water, totals: { ...d.totals, water_ml: Math.max(0, d.totals.water_ml + delta) } };
  });
}

interface WaterContext {
  dashboard: Dashboard | undefined;
  diary: DiaryDay | undefined;
}

async function snapshotWater(qc: QueryClient, date: ISODate): Promise<WaterContext> {
  await Promise.all([
    qc.cancelQueries({ queryKey: dashboardDayKey(date) }),
    qc.cancelQueries({ queryKey: diaryKeys.day(date), exact: true }),
  ]);
  return {
    dashboard: qc.getQueryData<Dashboard>(dashboardDayKey(date)),
    diary: qc.getQueryData<DiaryDay>(diaryKeys.day(date)),
  };
}

function restoreWater(qc: QueryClient, date: ISODate, ctx: WaterContext | undefined) {
  if (!ctx) return;
  qc.setQueryData(dashboardDayKey(date), ctx.dashboard);
  qc.setQueryData(diaryKeys.day(date), ctx.diary);
}

let tempId = -1;

/** Identifiant provisoire (négatif) d'un ajout d'eau pas encore confirmé par le serveur. */
export const isPendingWater = (w: WaterEntry): boolean => w.id < 0;

/** Ajout d'eau optimiste : les totaux sont mis à jour immédiatement, annulés en cas d'erreur. */
export function useAddWater() {
  const qc = useQueryClient();
  return useMutation<WaterEntry, unknown, { date: ISODate; ml: number }, WaterContext>({
    mutationFn: (input) => api<WaterEntry>('POST', '/api/diary/water', input),
    onMutate: async ({ date, ml }) => {
      const ctx = await snapshotWater(qc, date);
      patchWater(qc, date, ml, { id: tempId--, date, ml, created_at: new Date().toISOString() });
      return ctx;
    },
    onError: (_e, { date }, ctx) => restoreWater(qc, date, ctx),
    onSettled: () => invalidateDiary(qc),
  });
}

/** Suppression d'un ajout d'eau (optimiste également). */
export function useDeleteWater() {
  const qc = useQueryClient();
  return useMutation<void, unknown, { id: number; date: ISODate; ml: number }, WaterContext>({
    mutationFn: ({ id }) => api<void>('DELETE', `/api/diary/water/${id}`),
    onMutate: async ({ id, date, ml }) => {
      const ctx = await snapshotWater(qc, date);
      patchWater(qc, date, -ml, undefined, id);
      return ctx;
    },
    onError: (_e, { date }, ctx) => restoreWater(qc, date, ctx),
    onSettled: () => invalidateDiary(qc),
  });
}

// ───────────── Repas favoris ─────────────

export function useMealFavorites() {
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

export function useUpdateMealFavorite() {
  const qc = useQueryClient();
  return useMutation<MealFavorite, unknown, { id: number; input: MealFavoriteInput }>({
    mutationFn: ({ id, input }) => api<MealFavorite>('PUT', `/api/meal-favorites/${id}`, input),
    onSuccess: (fav) => {
      qc.setQueryData<MealFavorite[]>(diaryKeys.mealFavorites, (list) => list?.map((f) => (f.id === fav.id ? fav : f)));
      void qc.invalidateQueries({ queryKey: diaryKeys.mealFavorites });
    },
  });
}

export function useDeleteMealFavorite() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/meal-favorites/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<MealFavorite[]>(diaryKeys.mealFavorites, (list) => list?.filter((f) => f.id !== id));
      void qc.invalidateQueries({ queryKey: diaryKeys.mealFavorites });
    },
  });
}

export function useLogMealFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, date, meal }: { id: number; date: ISODate; meal: MealKey }) =>
      api<DiaryEntry[]>('POST', `/api/meal-favorites/${id}/log`, { date, meal }),
    onSuccess: () => invalidateDiary(qc),
  });
}
