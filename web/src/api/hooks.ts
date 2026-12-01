import { useQuery } from '@tanstack/react-query';
import type { HealthResponse, MeResponse } from '@shared/types';
import { api, isApiError } from './client';

export const queryKeys = {
  me: ['me'] as const,
  health: ['health'] as const,
};

/** Session courante : `MeResponse` si connecté, `null` si non authentifié (401). */
export function useMe() {
  return useQuery<MeResponse | null>({
    queryKey: queryKeys.me,
    queryFn: async () => {
      try {
        return await api<MeResponse>('GET', '/api/auth/me');
      } catch (e) {
        if (isApiError(e) && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: (count, e) => !(isApiError(e) && e.code === 'NETWORK') && count < 1,
  });
}

export function useHealth() {
  return useQuery<HealthResponse>({
    queryKey: queryKeys.health,
    queryFn: () => api<HealthResponse>('GET', '/api/health'),
    staleTime: 60_000,
  });
}
