/**
 * Hooks React Query du hub Entraînement : exercices, modèles, programmes, génération IA, historique et records.
 *
 * Clés :
 * - `['exercise-meta']` (partagée avec le sélecteur), `['exercises', 'list', filtres]`, `['exercises', 'detail', id]`,
 *   `['exercises', 'progress', id]`, `['exercises', 'last', id]` (préfixe commun `['exercises']`) ;
 * - `['templates']`, `['templates', id]` ; `['programs']`, `['programs', id]` ;
 * - `['workouts', 'history']` (pages), `['workouts', 'detail', id]` (préfixe commun `['workouts']`) ;
 * - `['records']`.
 */
import { keepPreviousData, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  Exercise,
  ExerciseHistoryPage,
  ExerciseInput,
  ExerciseMeta,
  ExerciseProgress,
  ExerciseSummary,
  LastPerformance,
  PersonalRecord,
  Program,
  ProgramDraft,
  ProgramGenerateRequest,
  ProgramInput,
  Workout,
  WorkoutSummary,
  WorkoutTemplate,
  WorkoutTemplateInput,
} from '@shared/types';
import { api } from './client';
import { queryKeys } from './hooks';

export interface ExerciseFilters {
  q?: string;
  muscle?: string;
  equipment?: string;
  category?: string;
}

export const trainingKeys = {
  exercises: ['exercises'] as const,
  exerciseList: (f: ExerciseFilters) => ['exercises', 'list', f] as const,
  /** Même clé que le sélecteur d'exercice (components/training) : une seule requête. */
  exerciseMeta: ['exercise-meta'] as const,
  exercise: (id: string) => ['exercises', 'detail', id] as const,
  exerciseProgress: (id: string, equipmentId: number | null = null) => ['exercises', 'progress', id, equipmentId] as const,
  exerciseLast: (id: string, equipmentId: number | null = null) => ['exercises', 'last', id, equipmentId] as const,
  exerciseHistory: (id: string, equipmentId: number | null = null) => ['exercises', 'history', id, equipmentId] as const,
  templates: ['templates'] as const,
  template: (id: number) => ['templates', id] as const,
  programs: ['programs'] as const,
  program: (id: number) => ['programs', id] as const,
  workouts: ['workouts'] as const,
  workoutHistory: ['workouts', 'history'] as const,
  workout: (id: string) => ['workouts', 'detail', id] as const,
  records: ['records'] as const,
};

export const EXERCISE_PAGE_SIZE = 30;
export const HISTORY_PAGE_SIZE = 20;

// ───────────── Exercices ─────────────

export function useExerciseMeta() {
  return useQuery<ExerciseMeta>({
    queryKey: trainingKeys.exerciseMeta,
    queryFn: () => api<ExerciseMeta>('GET', '/api/exercises/meta'),
    staleTime: Infinity,
  });
}

/** Libellés français : `label(meta.muscles, 'chest')` → « Pectoraux » (clé brute en repli). */
export function metaLabel(list: ReadonlyArray<{ key: string; label: string }> | undefined, key: string | null): string {
  if (key === null) return '–';
  return list?.find((x) => x.key === key)?.label ?? key;
}

function exerciseQueryString(f: ExerciseFilters, offset: number): string {
  const p = new URLSearchParams();
  if (f.q?.trim()) p.set('q', f.q.trim());
  if (f.muscle) p.set('muscle', f.muscle);
  if (f.equipment) p.set('equipment', f.equipment);
  if (f.category) p.set('category', f.category);
  p.set('limit', String(EXERCISE_PAGE_SIZE));
  p.set('offset', String(offset));
  return p.toString();
}

/** Recherche paginée (« Charger plus » via `fetchNextPage`) — partagée par la bibliothèque et le sélecteur d'exercice. */
export function useExerciseSearch(filters: ExerciseFilters, enabled = true) {
  return useInfiniteQuery({
    queryKey: trainingKeys.exerciseList(filters),
    enabled,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) =>
      api<ExerciseSummary[]>('GET', `/api/exercises?${exerciseQueryString(filters, pageParam)}`, undefined, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last, all) => (last.length < EXERCISE_PAGE_SIZE ? undefined : all.length * EXERCISE_PAGE_SIZE),
    staleTime: 5 * 60_000,
  });
}

const exerciseQuery = (id: string) => ({
  queryKey: trainingKeys.exercise(id),
  queryFn: () => api<Exercise>('GET', `/api/exercises/${encodeURIComponent(id)}`),
  staleTime: 10 * 60_000,
});

export function useExercise(id: string | undefined) {
  return useQuery<Exercise>({ ...exerciseQuery(id ?? ''), enabled: !!id });
}

/** Résout plusieurs exercices (modèles, programmes, séances ne portent que des identifiants). */
export function useExerciseMap(ids: ReadonlyArray<string>): Map<string, Exercise> {
  const unique = [...new Set(ids)];
  return useQueries({
    queries: unique.map((id) => exerciseQuery(id)),
    combine: (results) => {
      const map = new Map<string, Exercise>();
      results.forEach((r, i) => {
        const id = unique[i];
        if (r.data && id) map.set(id, r.data);
      });
      return map;
    },
  });
}

const equipmentQuery = (equipmentId: number | null) => (equipmentId ? `?equipment_id=${equipmentId}` : '');

/** Progression d'un exercice (phase 11 : filtrée par équipement si `equipmentId`). */
export function useExerciseProgress(id: string | undefined, equipmentId: number | null = null) {
  return useQuery<ExerciseProgress>({
    queryKey: trainingKeys.exerciseProgress(id ?? '', equipmentId),
    queryFn: () => api<ExerciseProgress>('GET', `/api/exercises/${encodeURIComponent(id ?? '')}/progress${equipmentQuery(equipmentId)}`),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}

/** Taille d'une page de l'historique série par série d'un exercice. */
export const EXERCISE_HISTORY_PAGE_SIZE = 10;

/** Historique série par série (phase 11), paginé par date (« Voir plus »), filtrable par équipement. */
export function useExerciseHistory(id: string | undefined, equipmentId: number | null = null) {
  return useInfiniteQuery({
    queryKey: trainingKeys.exerciseHistory(id ?? '', equipmentId),
    enabled: !!id,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam, signal }) => {
      const q = new URLSearchParams({ limit: String(EXERCISE_HISTORY_PAGE_SIZE) });
      if (equipmentId) q.set('equipment_id', String(equipmentId));
      if (pageParam) q.set('before', pageParam);
      return api<ExerciseHistoryPage>('GET', `/api/exercises/${encodeURIComponent(id ?? '')}/history?${q.toString()}`, undefined, { signal });
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_before ?? undefined,
  });
}

export function useExerciseLast(id: string | undefined, equipmentId: number | null = null) {
  return useQuery<LastPerformance | null>({
    queryKey: trainingKeys.exerciseLast(id ?? '', equipmentId),
    queryFn: () => api<LastPerformance | null>('GET', `/api/exercises/${encodeURIComponent(id ?? '')}/last${equipmentQuery(equipmentId)}`),
    enabled: !!id,
    placeholderData: keepPreviousData,
  });
}

export function useCreateExercise() {
  const qc = useQueryClient();
  return useMutation<Exercise, unknown, ExerciseInput>({
    mutationFn: (input) => api<Exercise>('POST', '/api/exercises', input),
    onSuccess: (ex) => {
      qc.setQueryData(trainingKeys.exercise(ex.id), ex);
      void qc.invalidateQueries({ queryKey: ['exercises', 'list'] });
    },
  });
}

// ───────────── Modèles ─────────────

export function useTemplates() {
  return useQuery<WorkoutTemplate[]>({
    queryKey: trainingKeys.templates,
    queryFn: () => api<WorkoutTemplate[]>('GET', '/api/templates'),
  });
}

export function useTemplate(id: number | null) {
  const qc = useQueryClient();
  return useQuery<WorkoutTemplate>({
    queryKey: trainingKeys.template(id ?? 0),
    queryFn: () => api<WorkoutTemplate>('GET', `/api/templates/${id}`),
    enabled: id !== null,
    initialData: () => (id === null ? undefined : qc.getQueryData<WorkoutTemplate[]>(trainingKeys.templates)?.find((t) => t.id === id)),
    initialDataUpdatedAt: () => qc.getQueryState(trainingKeys.templates)?.dataUpdatedAt,
  });
}

export function useSaveTemplate() {
  const qc = useQueryClient();
  return useMutation<WorkoutTemplate, unknown, { id?: number | null; input: WorkoutTemplateInput }>({
    mutationFn: ({ id, input }) =>
      id ? api<WorkoutTemplate>('PUT', `/api/templates/${id}`, input) : api<WorkoutTemplate>('POST', '/api/templates', input),
    onSuccess: (t) => {
      qc.setQueryData(trainingKeys.template(t.id), t);
      void qc.invalidateQueries({ queryKey: trainingKeys.templates, exact: true });
    },
  });
}

export function useDeleteTemplate() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/templates/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<WorkoutTemplate[]>(trainingKeys.templates, (l) => l?.filter((t) => t.id !== id));
      qc.removeQueries({ queryKey: trainingKeys.template(id) });
      void qc.invalidateQueries({ queryKey: trainingKeys.templates, exact: true });
    },
  });
}

// ───────────── Programmes ─────────────

export function usePrograms() {
  return useQuery<Program[]>({
    queryKey: trainingKeys.programs,
    queryFn: () => api<Program[]>('GET', '/api/programs'),
  });
}

export function useProgram(id: number | null) {
  const qc = useQueryClient();
  return useQuery<Program>({
    queryKey: trainingKeys.program(id ?? 0),
    queryFn: () => api<Program>('GET', `/api/programs/${id}`),
    enabled: id !== null,
    initialData: () => (id === null ? undefined : qc.getQueryData<Program[]>(trainingKeys.programs)?.find((p) => p.id === id)),
    initialDataUpdatedAt: () => qc.getQueryState(trainingKeys.programs)?.dataUpdatedAt,
  });
}

/** Un programme a changé : cache détail + liste (+ tableau de bord : prochain jour du programme actif). */
function programChanged(qc: QueryClient, p: Program, dashboard = false) {
  qc.setQueryData(trainingKeys.program(p.id), p);
  void qc.invalidateQueries({ queryKey: trainingKeys.programs });
  if (dashboard) void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
}

/** Création (POST, accepte aussi un brouillon IA) ou mise à jour (PUT). */
export function useSaveProgram() {
  const qc = useQueryClient();
  return useMutation<Program, unknown, { id?: number | null; input: ProgramInput | ProgramDraft }>({
    mutationFn: ({ id, input }) =>
      id ? api<Program>('PUT', `/api/programs/${id}`, input) : api<Program>('POST', '/api/programs', input),
    onSuccess: (p) => programChanged(qc, p, p.active),
  });
}

export function useDeleteProgram() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/programs/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<Program[]>(trainingKeys.programs, (l) => l?.filter((p) => p.id !== id));
      qc.removeQueries({ queryKey: trainingKeys.program(id) });
      void qc.invalidateQueries({ queryKey: trainingKeys.programs });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useActivateProgram() {
  const qc = useQueryClient();
  return useMutation<Program, unknown, number>({
    mutationFn: (id) => api<Program>('POST', `/api/programs/${id}/activate`),
    onSuccess: (p) => {
      // Un seul programme actif : les autres sont désactivés côté serveur.
      qc.setQueryData<Program[]>(trainingKeys.programs, (l) =>
        l?.map((x) => (x.id === p.id ? p : x.active ? { ...x, active: false } : x)),
      );
      programChanged(qc, p, true);
    },
  });
}

export function useDeactivateProgram() {
  const qc = useQueryClient();
  return useMutation<Program, unknown, number>({
    mutationFn: (id) => api<Program>('POST', `/api/programs/${id}/deactivate`),
    onSuccess: (p) => programChanged(qc, p, true),
  });
}

export function useDuplicateProgram() {
  const qc = useQueryClient();
  return useMutation<Program, unknown, number>({
    mutationFn: (id) => api<Program>('POST', `/api/programs/${id}/duplicate`),
    onSuccess: (p) => programChanged(qc, p),
  });
}

/** Génération IA (30 à 60 s) : renvoie un brouillon à relire avant enregistrement. */
export function useGenerateProgram() {
  const qc = useQueryClient();
  return useMutation<ProgramDraft, unknown, ProgramGenerateRequest>({
    mutationFn: (input) => api<ProgramDraft>('POST', '/api/ai/generate-program', input),
    // Quota IA (`me.ai.used_today`) à rafraîchir après chaque appel.
    onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

// ───────────── Historique & records ─────────────

export function useWorkoutHistory() {
  return useInfiniteQuery({
    queryKey: trainingKeys.workoutHistory,
    queryFn: ({ pageParam }) => {
      const p = new URLSearchParams({ limit: String(HISTORY_PAGE_SIZE) });
      if (pageParam) p.set('before', pageParam);
      return api<WorkoutSummary[]>('GET', `/api/workouts?${p.toString()}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.length < HISTORY_PAGE_SIZE ? undefined : (last[last.length - 1]?.started_at ?? undefined)),
  });
}

export function useWorkoutDetail(id: string | undefined) {
  return useQuery<Workout>({
    queryKey: trainingKeys.workout(id ?? ''),
    queryFn: () => api<Workout>('GET', `/api/workouts/${encodeURIComponent(id ?? '')}`),
    enabled: !!id,
  });
}

export function useDeleteWorkoutFromHistory() {
  const qc = useQueryClient();
  return useMutation<void, unknown, string>({
    mutationFn: (id) => api<void>('DELETE', `/api/workouts/${encodeURIComponent(id)}`),
    onSuccess: (_v, id) => {
      qc.removeQueries({ queryKey: trainingKeys.workout(id) });
      void qc.invalidateQueries({ queryKey: trainingKeys.workouts });
      void qc.invalidateQueries({ queryKey: trainingKeys.records });
      void qc.invalidateQueries({ queryKey: ['exercises', 'progress'] });
      void qc.invalidateQueries({ queryKey: ['exercises', 'last'] });
      void qc.invalidateQueries({ queryKey: queryKeys.dashboard });
    },
  });
}

export function useRecords() {
  return useQuery<PersonalRecord[]>({
    queryKey: trainingKeys.records,
    queryFn: () => api<PersonalRecord[]>('GET', '/api/records'),
  });
}
