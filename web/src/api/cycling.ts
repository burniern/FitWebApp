/**
 * Objectifs différents les jours d'entraînement et les jours de repos (phase 18).
 * Clés : `['cycling']` (réglage et plan), `['cycling', 'days', from, to]` (type et objectifs de chaque jour).
 * Toute modification invalide aussi le tableau de bord et le journal (objectifs du jour).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { CyclingResponse, CyclingSettings, DayPlan, DayTypeInput, ISODate } from '@shared/types';
import { api } from './client';
import { queryKeys } from './hooks';

export const cyclingKeys = {
  all: queryKeys.cycling,
  days: (from: ISODate, to: ISODate) => [...queryKeys.cycling, 'days', from, to] as const,
};

/** Après un changement de réglage ou de type de jour : objectifs du jour à relire. */
export function invalidateDayTargets(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: cyclingKeys.all });
  void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
  void qc.invalidateQueries({ queryKey: queryKeys.diary });
}

export function useCycling(enabled = true) {
  return useQuery<CyclingResponse>({
    queryKey: cyclingKeys.all,
    queryFn: () => api<CyclingResponse>('GET', '/api/cycling'),
    enabled,
  });
}

export function useSaveCycling() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (settings: CyclingSettings) => api<CyclingResponse>('PUT', '/api/cycling', settings),
    onSuccess: (data) => {
      qc.setQueryData(cyclingKeys.all, data);
      invalidateDayTargets(qc);
    },
  });
}

/** Type et objectifs de chaque jour de [from, to] (92 jours au plus). */
export function useDayPlans(from: ISODate, to: ISODate, enabled = true) {
  return useQuery<DayPlan[]>({
    queryKey: cyclingKeys.days(from, to),
    queryFn: () => api<DayPlan[]>('GET', `/api/cycling/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** Choisit le type d'un jour (prioritaire sur la détection) ; « auto » revient à la détection. */
export function useSetDayType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: DayTypeInput) => api<DayPlan>('PUT', '/api/cycling/day', input),
    onSuccess: () => invalidateDayTargets(qc),
  });
}
