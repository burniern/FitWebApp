/**
 * Coach (phase 11, docs/COACH.md) : matériel (lieux, équipements, liens), fourchettes par exercice, suggestions et
 * séance proposée. Le matériel et les dernières performances sont mis en cache (IndexedDB) pour que les suggestions
 * restent calculables hors ligne (`localSuggestion`).
 *
 * Clés React Query : `['coach', 'locations']`, `['coach', 'links', locationId]`, `['coach', 'target', exerciseId]`,
 * `['coach', 'suggestion', exerciseId, equipmentId]`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  CoachSessionRequest,
  CoachSessionResponse,
  CoachSuggestion,
  ExerciseEquipmentLink,
  ExerciseEquipmentLinkInput,
  ExerciseMeasure,
  ExerciseTarget,
  ExerciseTargetInput,
  GymEquipment,
  GymEquipmentInput,
  GymLocation,
  GymLocationInput,
  LastPerformance,
} from '@shared/types';
import { api, isApiError } from './client';
import { loadGear, loadLast, saveGear, saveLast } from '../lib/coachCache';
import { defaultLocation, localSuggestion } from '../lib/coach';

export const coachKeys = {
  all: ['coach'] as const,
  locations: ['coach', 'locations'] as const,
  links: (locationId: number) => ['coach', 'links', locationId] as const,
  target: (exerciseId: string) => ['coach', 'target', exerciseId] as const,
  suggestion: (exerciseId: string, equipmentId: number | null) => ['coach', 'suggestion', exerciseId, equipmentId] as const,
};

const isNetwork = (e: unknown) => !isApiError(e) || e.code === 'NETWORK' || e.status === 0;

// ───────────── Matériel ─────────────

/** Lieux + équipements (réseau, puis cache IndexedDB hors ligne). */
export async function fetchGear(): Promise<GymLocation[]> {
  try {
    const list = await api<GymLocation[]>('GET', '/api/coach/locations');
    void saveGear(list);
    return list;
  } catch (e) {
    if (isNetwork(e)) {
      const cached = await loadGear();
      if (cached) return cached;
    }
    throw e;
  }
}

/** Matériel sans jamais échouer (null si inconnu) : démarrage de séance, hors ligne compris. */
export async function fetchGearSafe(): Promise<GymLocation[] | null> {
  try {
    return await fetchGear();
  } catch {
    return loadGear();
  }
}

export function useGymLocations() {
  return useQuery<GymLocation[]>({ queryKey: coachKeys.locations, queryFn: fetchGear, staleTime: 60_000 });
}

function useGearMutation<TVars, TResult>(fn: (v: TVars) => Promise<TResult>) {
  const qc = useQueryClient();
  return useMutation<TResult, unknown, TVars>({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: coachKeys.all });
    },
  });
}

export const useCreateLocation = () => useGearMutation((input: GymLocationInput) => api<GymLocation>('POST', '/api/coach/locations', input));
export const useUpdateLocation = () =>
  useGearMutation(({ id, input }: { id: number; input: GymLocationInput }) => api<GymLocation>('PUT', `/api/coach/locations/${id}`, input));
export const useDeleteLocation = () => useGearMutation((id: number) => api<void>('DELETE', `/api/coach/locations/${id}`));

export const useSaveEquipment = () =>
  useGearMutation(({ id, input }: { id?: number | null; input: GymEquipmentInput }) =>
    id ? api<GymEquipment>('PUT', `/api/coach/equipment/${id}`, input) : api<GymEquipment>('POST', '/api/coach/equipment', input),
  );
export const useDeleteEquipment = () => useGearMutation((id: number) => api<void>('DELETE', `/api/coach/equipment/${id}`));

export function useLinks(locationId: number | null) {
  return useQuery<ExerciseEquipmentLink[]>({
    queryKey: coachKeys.links(locationId ?? 0),
    queryFn: () => api<ExerciseEquipmentLink[]>('GET', `/api/coach/links?location_id=${locationId}`),
    enabled: locationId !== null,
  });
}

export const createLink = (input: ExerciseEquipmentLinkInput) => api<ExerciseEquipmentLink>('POST', '/api/coach/links', input);
export const deleteLink = (id: number) => api<void>('DELETE', `/api/coach/links/${id}`);

// ───────────── Fourchettes ─────────────

export function useExerciseTarget(exerciseId: string | undefined) {
  return useQuery<ExerciseTarget>({
    queryKey: coachKeys.target(exerciseId ?? ''),
    queryFn: () => api<ExerciseTarget>('GET', `/api/coach/targets/${encodeURIComponent(exerciseId ?? '')}`),
    enabled: !!exerciseId,
  });
}

export function useSaveExerciseTarget(exerciseId: string) {
  const qc = useQueryClient();
  return useMutation<ExerciseTarget, unknown, ExerciseTargetInput>({
    mutationFn: (input) => api<ExerciseTarget>('PUT', `/api/coach/targets/${encodeURIComponent(exerciseId)}`, input),
    onSuccess: (t) => {
      qc.setQueryData(coachKeys.target(exerciseId), t);
      void qc.invalidateQueries({ queryKey: ['coach', 'suggestion', exerciseId] });
    },
  });
}

export function useResetExerciseTarget(exerciseId: string) {
  const qc = useQueryClient();
  return useMutation<void, unknown, void>({
    mutationFn: () => api<void>('DELETE', `/api/coach/targets/${encodeURIComponent(exerciseId)}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: coachKeys.target(exerciseId) });
      void qc.invalidateQueries({ queryKey: ['coach', 'suggestion', exerciseId] });
    },
  });
}

// ───────────── Dernière performance (avec cache hors ligne) ─────────────

/** Dernière performance : réseau (mise en cache), sinon cache IndexedDB, sinon null. */
export async function fetchLastCached(exerciseId: string, equipmentId?: number | null): Promise<LastPerformance | null> {
  const q = equipmentId ? `?equipment_id=${equipmentId}` : '';
  try {
    const last = await api<LastPerformance | null>('GET', `/api/exercises/${encodeURIComponent(exerciseId)}/last${q}`);
    if (!equipmentId) void saveLast(exerciseId, last);
    return last;
  } catch {
    return (await loadLast(exerciseId)) ?? null;
  }
}

// ───────────── Suggestions ─────────────

export interface SuggestionRequest {
  exercises: Array<{
    id: string;
    /** undefined : exercice inconnu (hors ligne). */
    catalog_equipment: string | null | undefined;
    /** Équipement imposé (sélecteur) ; null/absent = choix automatique ; COACH_EQUIPMENT_NONE (-1) = aucun (pas standard). */
    equipment_id?: number | null;
    /** Dernière performance connue (calcul local). */
    last?: LastPerformance | null;
    /** Fourchette du modèle / programme (« 8-12 »), séries de travail. */
    reps_text?: string | null;
    work_sets?: number | null;
    /** Phase 18 : exercice au temps / sans charge (calcul local : progression en durée ou en répétitions). */
    measure?: ExerciseMeasure;
    loadable?: boolean;
  }>;
  location_id?: number | null;
  template_id?: number | null;
  program_id?: number | null;
  day_index?: number | null;
  /** Matériel connu (sinon chargé depuis le réseau / cache). */
  gear?: GymLocation[] | null;
  /** Équipements du lieu à utiliser pour le calcul local (prioritaire sur `gear`). */
  equipment?: GymEquipment[] | null;
}

export interface SuggestionResult {
  suggestions: CoachSuggestion[];
  /** true : calculées localement (hors ligne ou serveur indisponible). */
  local: boolean;
}

/**
 * Suggestions du coach : `GET /api/coach/suggestions`, sinon calcul local (`suggestNext`) à partir de la dernière
 * performance connue et du matériel en cache. Ne lève jamais.
 */
export async function fetchSuggestions(req: SuggestionRequest): Promise<SuggestionResult> {
  if (req.exercises.length === 0) return { suggestions: [], local: false };
  const params = new URLSearchParams({ exercise_ids: req.exercises.map((e) => e.id).join(',') });
  if (req.location_id) params.set('location_id', String(req.location_id));
  if (req.exercises.some((e) => e.equipment_id)) params.set('equipment_ids', req.exercises.map((e) => e.equipment_id ?? 0).join(','));
  if (req.template_id) params.set('template_id', String(req.template_id));
  if (req.program_id) {
    params.set('program_id', String(req.program_id));
    if (req.day_index != null) params.set('day_index', String(req.day_index));
  }
  try {
    const list = await api<CoachSuggestion[]>('GET', `/api/coach/suggestions?${params.toString()}`);
    if (Array.isArray(list) && list.length === req.exercises.length) return { suggestions: list, local: false };
  } catch {
    /* repli local ci-dessous */
  }
  return { suggestions: await localSuggestions(req), local: true };
}

/** Calcul local (hors ligne) des suggestions. */
export async function localSuggestions(req: SuggestionRequest): Promise<CoachSuggestion[]> {
  let equipment = req.equipment ?? null;
  if (!equipment) {
    const gear = req.gear ?? (await loadGear());
    const loc = req.location_id ? (gear?.find((l) => l.id === req.location_id) ?? null) : defaultLocation(gear);
    equipment = loc?.equipment ?? [];
  }
  return Promise.all(
    req.exercises.map(async (e) =>
      localSuggestion({
        exercise_id: e.id,
        catalog_equipment: e.catalog_equipment,
        equipment: equipment ?? [],
        equipment_id: e.equipment_id ?? null,
        last: e.last !== undefined ? e.last : ((await loadLast(e.id)) ?? null),
        reps_text: e.reps_text ?? null,
        work_sets: e.work_sets ?? null,
        measure: e.measure,
        loadable: e.loadable,
      }),
    ),
  );
}

/** Suggestion d'un exercice (fiche exercice : prochaine cible). */
export function useExerciseSuggestion(exerciseId: string | undefined, equipmentId: number | null, catalogEquipment: string | null) {
  return useQuery<CoachSuggestion | null>({
    queryKey: coachKeys.suggestion(exerciseId ?? '', equipmentId),
    enabled: !!exerciseId,
    queryFn: async () => {
      const r = await fetchSuggestions({ exercises: [{ id: exerciseId ?? '', catalog_equipment: catalogEquipment, equipment_id: equipmentId }] });
      return r.suggestions[0] ?? null;
    },
  });
}

// ───────────── Séance proposée ─────────────

export function useProposeSession() {
  return useMutation<CoachSessionResponse, unknown, CoachSessionRequest>({
    mutationFn: (input) => api<CoachSessionResponse>('POST', '/api/coach/session', input),
  });
}
