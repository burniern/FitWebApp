import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Dashboard, DiaryDay, DiarySummaryDay, ISODate, WaterEntry } from '@shared/types';
import { api } from './client';

/**
 * Clés React Query du tableau de bord et du journal.
 * - `['dashboard', date]` : tableau de bord d'un jour ;
 * - `['diary', date]` : journal d'un jour (partagé avec la page Journal) ;
 * - `['diary', 'summary', from, to]` : historique (invalidé avec le journal).
 */
export const dashboardKeys = {
  all: ['dashboard'] as const,
  day: (date: ISODate) => ['dashboard', date] as const,
  diaryAll: ['diary'] as const,
  diary: (date: ISODate) => ['diary', date] as const,
  summary: (from: ISODate, to: ISODate) => ['diary', 'summary', from, to] as const,
};

export function useDashboard(date: ISODate) {
  return useQuery<Dashboard>({
    queryKey: dashboardKeys.day(date),
    queryFn: () => api<Dashboard>('GET', `/api/dashboard?date=${encodeURIComponent(date)}`),
  });
}

/** Totaux par jour (le serveur ne renvoie que les jours ayant des saisies). */
export function useDiarySummary(from: ISODate, to: ISODate) {
  return useQuery<DiarySummaryDay[]>({
    queryKey: dashboardKeys.summary(from, to),
    queryFn: () =>
      api<DiarySummaryDay[]>('GET', `/api/diary/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    placeholderData: keepPreviousData,
  });
}

function invalidateDiary(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: dashboardKeys.all });
  void qc.invalidateQueries({ queryKey: dashboardKeys.diaryAll });
}

/** Ajoute `delta` ml d'eau aux caches du jour (tableau de bord et journal), si présents. */
function patchWater(qc: QueryClient, date: ISODate, delta: number, entry?: WaterEntry, removeId?: number) {
  qc.setQueryData<Dashboard>(dashboardKeys.day(date), (d) =>
    d ? { ...d, totals: { ...d.totals, water_ml: Math.max(0, d.totals.water_ml + delta) } } : d,
  );
  qc.setQueryData<DiaryDay>(dashboardKeys.diary(date), (d) => {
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

let tempId = -1;

/** Ajout d'eau optimiste : les totaux sont mis à jour immédiatement, annulés en cas d'erreur. */
export function useAddWater() {
  const qc = useQueryClient();
  return useMutation<WaterEntry, unknown, { date: ISODate; ml: number }, WaterContext>({
    mutationFn: (input) => api<WaterEntry>('POST', '/api/diary/water', input),
    onMutate: async ({ date, ml }) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: dashboardKeys.day(date) }),
        qc.cancelQueries({ queryKey: dashboardKeys.diary(date), exact: true }),
      ]);
      const ctx: WaterContext = {
        dashboard: qc.getQueryData<Dashboard>(dashboardKeys.day(date)),
        diary: qc.getQueryData<DiaryDay>(dashboardKeys.diary(date)),
      };
      patchWater(qc, date, ml, { id: tempId--, date, ml, created_at: new Date().toISOString() });
      return ctx;
    },
    onError: (_e, { date }, ctx) => {
      if (!ctx) return;
      qc.setQueryData(dashboardKeys.day(date), ctx.dashboard);
      qc.setQueryData(dashboardKeys.diary(date), ctx.diary);
    },
    onSettled: () => invalidateDiary(qc),
  });
}

/** Suppression d'une entrée d'eau (optimiste également). */
export function useDeleteWater() {
  const qc = useQueryClient();
  return useMutation<void, unknown, { id: number; date: ISODate; ml: number }, WaterContext>({
    mutationFn: ({ id }) => api<void>('DELETE', `/api/diary/water/${id}`),
    onMutate: async ({ id, date, ml }) => {
      await Promise.all([
        qc.cancelQueries({ queryKey: dashboardKeys.day(date) }),
        qc.cancelQueries({ queryKey: dashboardKeys.diary(date), exact: true }),
      ]);
      const ctx: WaterContext = {
        dashboard: qc.getQueryData<Dashboard>(dashboardKeys.day(date)),
        diary: qc.getQueryData<DiaryDay>(dashboardKeys.diary(date)),
      };
      patchWater(qc, date, -ml, undefined, id);
      return ctx;
    },
    onError: (_e, { date }, ctx) => {
      if (!ctx) return;
      qc.setQueryData(dashboardKeys.day(date), ctx.dashboard);
      qc.setQueryData(dashboardKeys.diary(date), ctx.diary);
    },
    onSettled: () => invalidateDiary(qc),
  });
}
