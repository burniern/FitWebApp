/**
 * Cardio (phase 18) : requêtes React Query. Clés : `['cardio', 'list', activité]`, `['cardio', 'stats', activité, semaines]`,
 * `['cardio', 'detail', id]` (préfixe commun `['cardio']`). Les écritures passent par la file hors ligne
 * (`lib/cardio.ts`) ; chaque synchronisation invalide le cardio et le tableau de bord.
 */
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { CardioActivity, CardioSession, CardioStats } from '@shared/types';
import { cardioStore } from '../lib/cardio';
import { api } from './client';
import { queryKeys } from './hooks';

export const cardioKeys = {
  all: ['cardio'] as const,
  list: (activity: CardioActivity | null) => ['cardio', 'list', activity] as const,
  stats: (activity: CardioActivity | null, weeks: number) => ['cardio', 'stats', activity, weeks] as const,
  detail: (id: string) => ['cardio', 'detail', id] as const,
};

export const CARDIO_LIST_LIMIT = 100;

export function useCardioList(activity: CardioActivity | null = null) {
  return useQuery<CardioSession[]>({
    queryKey: cardioKeys.list(activity),
    queryFn: () => api<CardioSession[]>('GET', `/api/cardio?limit=${CARDIO_LIST_LIMIT}${activity ? `&activity=${activity}` : ''}`),
  });
}

export function useCardioStats(activity: CardioActivity | null = null, weeks = 12) {
  return useQuery<CardioStats>({
    queryKey: cardioKeys.stats(activity, weeks),
    queryFn: () => api<CardioStats>('GET', `/api/cardio/stats?weeks=${weeks}${activity ? `&activity=${activity}` : ''}`),
  });
}

export function useCardioSession(id: string | null) {
  return useQuery<CardioSession>({
    queryKey: cardioKeys.detail(id ?? ''),
    queryFn: () => api<CardioSession>('GET', `/api/cardio/${id}`),
    enabled: id !== null,
  });
}

export function invalidateCardio(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: cardioKeys.all });
  void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
  // Historique d'entraînement (liste fusionnée).
  void qc.invalidateQueries({ queryKey: ['workouts', 'history'] });
}

/** Branche la file hors ligne du cardio sur le cache React Query (monté une fois sous la garde d'authentification). */
export function useCardioSync(): void {
  const qc = useQueryClient();
  useEffect(() => {
    cardioStore.onSynced = () => invalidateCardio(qc);
    void cardioStore.init();
    return () => {
      cardioStore.onSynced = null;
    };
  }, [qc]);
}
