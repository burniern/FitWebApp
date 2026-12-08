import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  HealthResponse,
  Measurement,
  MeasurementInput,
  MeResponse,
  Profile,
  ProfileInput,
  ProfilePreview,
  ProfileResponse,
  WeightEntry,
  WeightInput,
} from '@shared/types';
import { api, isApiError } from './client';

export const queryKeys = {
  me: ['me'] as const,
  health: ['health'] as const,
  profile: ['profile'] as const,
  profilePreview: (input: unknown) => ['profile-preview', input] as const,
  weights: ['weights'] as const,
  measurements: ['measurements'] as const,
  dashboard: ['dashboard'] as const,
  /** Journal (jours et historiques) : contient les objectifs du jour, qui dépendent du profil et du poids. */
  diary: ['diary'] as const,
  /** Objectifs jours d'entraînement / de repos (phase 18) : calculés sur les objectifs de base. */
  cycling: ['cycling'] as const,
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

// ───────────── Profil ─────────────

/** Profil enregistré (null tant que l'onboarding n'est pas fait). */
export function useProfile() {
  return useQuery<Profile | null>({
    queryKey: queryKeys.profile,
    queryFn: async () => (await api<ProfileResponse>('GET', '/api/profile')).profile,
  });
}

export type ProfilePreviewInput = Omit<ProfileInput, 'targets' | 'targets_mode'>;

/** Calcul des objectifs sans sauvegarde. Désactivé tant que `input` est null (formulaire incomplet). */
export function useProfilePreview(input: ProfilePreviewInput | null) {
  return useQuery<ProfilePreview>({
    queryKey: queryKeys.profilePreview(input),
    queryFn: () => api<ProfilePreview>('POST', '/api/profile/preview', { ...input, targets_mode: 'auto' }),
    enabled: input !== null,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

export function useSaveProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ProfileInput) => api<ProfileResponse>('PUT', '/api/profile', input),
    onSuccess: (data) => {
      qc.setQueryData(queryKeys.profile, data.profile);
      // Le profil enregistre aussi la pesée du jour et passe la session en « onboarded ».
      void qc.invalidateQueries({ queryKey: queryKeys.me });
      void qc.invalidateQueries({ queryKey: queryKeys.weights });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
      void qc.invalidateQueries({ queryKey: queryKeys.diary });
      void qc.invalidateQueries({ queryKey: queryKeys.cycling });
    },
  });
}

// ───────────── Corps ─────────────

const byDateDesc = <T extends { date: string }>(a: T, b: T) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);

/** Pesées (le serveur renvoie `WeightEntry[]` trié par date croissante), triées ici de la plus récente à la plus ancienne. */
export function useWeights() {
  return useQuery<WeightEntry[]>({
    queryKey: queryKeys.weights,
    queryFn: async () => (await api<WeightEntry[]>('GET', '/api/weights')).sort(byDateDesc),
  });
}

function useBodyInvalidation(kind: 'weights' | 'measurements') {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: queryKeys[kind] });
    void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    // Le poids du profil suit la dernière pesée côté serveur (et les objectifs automatiques du journal).
    if (kind === 'weights') {
      void qc.invalidateQueries({ queryKey: queryKeys.profile });
      void qc.invalidateQueries({ queryKey: queryKeys.diary });
      void qc.invalidateQueries({ queryKey: queryKeys.cycling });
    }
  };
}

export function useAddWeight() {
  const invalidate = useBodyInvalidation('weights');
  return useMutation({
    mutationFn: (input: WeightInput) => api<WeightEntry>('POST', '/api/weights', input),
    onSuccess: invalidate,
  });
}

export function useDeleteWeight() {
  const invalidate = useBodyInvalidation('weights');
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/weights/${id}`),
    onSuccess: invalidate,
  });
}

/** Mensurations, triées de la plus récente à la plus ancienne. */
export function useMeasurements() {
  return useQuery<Measurement[]>({
    queryKey: queryKeys.measurements,
    queryFn: async () => (await api<Measurement[]>('GET', '/api/measurements')).sort(byDateDesc),
  });
}

export function useAddMeasurement() {
  const invalidate = useBodyInvalidation('measurements');
  return useMutation({
    mutationFn: (input: MeasurementInput) => api<Measurement>('POST', '/api/measurements', input),
    onSuccess: invalidate,
  });
}

export function useDeleteMeasurement() {
  const invalidate = useBodyInvalidation('measurements');
  return useMutation({
    mutationFn: (id: number) => api<void>('DELETE', `/api/measurements/${id}`),
    onSuccess: invalidate,
  });
}
