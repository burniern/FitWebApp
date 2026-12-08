import { useQuery } from '@tanstack/react-query';
import type { Dashboard, ISODate } from '@shared/types';
import { api } from './client';
import { dashboardDayKey } from './diary';

/**
 * Tableau de bord d'un jour (clé `['dashboard', date]`). Invalidé par toute modification du journal
 * (api/diary.ts), du profil et des pesées (api/hooks.ts). Eau, historique : voir api/diary.ts.
 */
export function useDashboard(date: ISODate) {
  return useQuery<Dashboard>({
    queryKey: dashboardDayKey(date),
    queryFn: () => api<Dashboard>('GET', `/api/dashboard?date=${encodeURIComponent(date)}`),
    // Le type du jour dépend aussi des séances (terminées ailleurs, parfois hors ligne) : relu à chaque affichage.
    refetchOnMount: 'always',
  });
}
