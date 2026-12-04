import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  BatchImportRequest,
  BatchMealSlot,
  BatchPlan,
  BatchPlanRequest,
  BatchPlanSummary,
  BatchRecipe,
  BatchSlotLogRequest,
  DiaryEntry,
  ISODate,
  KitchenSettings,
  MealKey,
  ShoppingItem,
} from '@shared/types';
import { api, isApiError } from './client';
import { invalidateDiary } from './diary';
import { isTerminalStatus, setChecked } from '../lib/batch';
import { batchStore, type PendingCheck } from '../lib/batchStore';
import { setWatchedPlan } from '../lib/batchWatch';

/** Créneau « prévu » : le serveur peut joindre le titre et l'image de la recette (champs facultatifs). */
export type PlannedSlot = BatchMealSlot;

export const batchKeys = {
  all: ['batch'] as const,
  kitchen: ['batch', 'kitchen'] as const,
  plans: ['batch', 'plans'] as const,
  plan: (id: number) => ['batch', 'plan', id] as const,
  slots: (date: ISODate) => ['batch', 'slots', date] as const,
  library: ['batch', 'library'] as const,
};

/** Intervalle d'interrogation pendant la génération (modifiable pour les tests). */
let pollMs = 3000;
export function setBatchPollInterval(ms: number): void {
  pollMs = ms;
}

const isNetworkError = (e: unknown) => isApiError(e) && e.code === 'NETWORK';
const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

// ───────────── Ma cuisine ─────────────

export function useKitchen() {
  return useQuery<KitchenSettings>({
    queryKey: batchKeys.kitchen,
    queryFn: () => api<KitchenSettings>('GET', '/api/batch/kitchen'),
    staleTime: 5 * 60_000,
  });
}

export function useSaveKitchen() {
  const qc = useQueryClient();
  return useMutation<KitchenSettings, unknown, KitchenSettings>({
    mutationFn: (input) => api<KitchenSettings>('PUT', '/api/batch/kitchen', input),
    onSuccess: (k) => {
      qc.setQueryData(batchKeys.kitchen, k);
      // L'ordre des rayons change le tri des listes de courses.
      void qc.invalidateQueries({ queryKey: ['batch', 'plan'] });
    },
  });
}

// ───────────── Plans ─────────────

export function useBatchPlans() {
  return useQuery<BatchPlanSummary[]>({
    queryKey: batchKeys.plans,
    queryFn: () => api<BatchPlanSummary[]>('GET', '/api/batch/plans'),
  });
}

/** Le contrat annonce `202 BatchPlanSummary` (ou `{ plan }`) : on accepte les deux formes. */
function unwrapSummary(r: BatchPlanSummary | { plan: BatchPlanSummary }): BatchPlanSummary {
  return 'plan' in r && typeof r.plan === 'object' && r.plan !== null ? r.plan : (r as BatchPlanSummary);
}

/**
 * Plan détaillé. Pendant la génération : interrogé toutes les 3 s jusqu'à `done` / `failed`.
 * Plan prêt : copie dans IndexedDB (consultation hors ligne en magasin) ; hors ligne, la copie est servie.
 */
export function useBatchPlan(id: number | null, opts: { poll?: boolean } = {}) {
  const poll = opts.poll ?? true;
  return useQuery<BatchPlan>({
    queryKey: batchKeys.plan(id ?? 0),
    enabled: id !== null,
    queryFn: async () => {
      const store = batchStore();
      try {
        const plan = await store.applyPending(await api<BatchPlan>('GET', `/api/batch/plans/${id}`));
        if (plan.status === 'done') void store.savePlan(plan).catch(() => undefined);
        return plan;
      } catch (e) {
        if (isNetworkError(e) && id !== null) {
          const cached = await store.loadPlan(id).catch(() => null);
          if (cached) return cached;
        }
        throw e;
      }
    },
    refetchInterval: (q) => {
      const s = q.state.data?.status;
      return poll && s && !isTerminalStatus(s) ? pollMs : false;
    },
  });
}

export function useCreatePlan() {
  const qc = useQueryClient();
  return useMutation<BatchPlanSummary, unknown, BatchPlanRequest>({
    mutationFn: async (req) => unwrapSummary(await api<BatchPlanSummary | { plan: BatchPlanSummary }>('POST', '/api/batch/plans', req)),
    onSuccess: (s) => {
      setWatchedPlan(s.id);
      void qc.invalidateQueries({ queryKey: batchKeys.plans });
    },
  });
}

export function useDeletePlan() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/batch/plans/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<BatchPlanSummary[]>(batchKeys.plans, (l) => l?.filter((p) => p.id !== id));
      qc.removeQueries({ queryKey: batchKeys.plan(id) });
      void qc.invalidateQueries({ queryKey: batchKeys.plans });
    },
  });
}

export function useReplaceRecipe(planId: number) {
  const qc = useQueryClient();
  return useMutation<BatchPlanSummary, unknown, number>({
    mutationFn: async (recipeId) =>
      unwrapSummary(
        await api<BatchPlanSummary | { plan: BatchPlanSummary }>(
          'POST',
          `/api/batch/plans/${planId}/recipes/${recipeId}/replace`,
        ),
      ),
    onSuccess: (s) => {
      // Le plan repasse en génération : l'interrogation reprend.
      qc.setQueryData<BatchPlan>(batchKeys.plan(planId), (p) =>
        p ? { ...p, status: s.status, progress: s.progress, message: s.message } : p,
      );
      if (!isTerminalStatus(s.status)) setWatchedPlan(planId);
      void qc.invalidateQueries({ queryKey: batchKeys.plan(planId) });
      void qc.invalidateQueries({ queryKey: batchKeys.plans });
    },
  });
}

// ───────────── Liste des courses (optimiste + file hors ligne) ─────────────

const sendCheck = (c: PendingCheck) =>
  api<ShoppingItem>('PATCH', `/api/batch/plans/${c.planId}/shopping/${encodeURIComponent(c.key)}`, { checked: c.checked });

export type ToggleResult = { item: ShoppingItem | null; queued: boolean };

export function useToggleShopping(planId: number) {
  const qc = useQueryClient();
  return useMutation<ToggleResult, unknown, { key: string; checked: boolean }, { prev: BatchPlan | undefined }>({
    mutationFn: async ({ key, checked }) => {
      const c = { planId, key, checked };
      if (isOffline()) {
        await batchStore().enqueue(c);
        return { item: null, queued: true };
      }
      try {
        return { item: await sendCheck(c), queued: false };
      } catch (e) {
        if (isNetworkError(e)) {
          await batchStore().enqueue(c);
          return { item: null, queued: true };
        }
        throw e;
      }
    },
    onMutate: async ({ key, checked }) => {
      await qc.cancelQueries({ queryKey: batchKeys.plan(planId) });
      const prev = qc.getQueryData<BatchPlan>(batchKeys.plan(planId));
      if (prev) {
        const next = { ...prev, shopping: setChecked(prev.shopping, key, checked) };
        qc.setQueryData(batchKeys.plan(planId), next);
        if (next.status === 'done') void batchStore().savePlan(next).catch(() => undefined);
      }
      return { prev };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(batchKeys.plan(planId), ctx.prev);
        void batchStore().savePlan(ctx.prev).catch(() => undefined);
      }
    },
  });
}

/** Rejoue les coches faites hors ligne (au démarrage et au retour du réseau). */
export async function syncPendingChecks(qc: QueryClient): Promise<number> {
  const store = batchStore();
  if ((await store.pending()).length === 0) return 0;
  const n = await store.flush(sendCheck);
  if (n > 0) void qc.invalidateQueries({ queryKey: ['batch', 'plan'] });
  return n;
}

export function useBatchShoppingSync(): void {
  const qc = useQueryClient();
  useEffect(() => {
    const run = () => void syncPendingChecks(qc).catch(() => undefined);
    run();
    window.addEventListener('online', run);
    return () => window.removeEventListener('online', run);
  }, [qc]);
}

// ───────────── Créneaux « prévus » (journal) ─────────────

export function useBatchSlots(date: ISODate) {
  return useQuery<PlannedSlot[]>({
    queryKey: batchKeys.slots(date),
    queryFn: () => api<PlannedSlot[]>('GET', `/api/batch/slots?date=${encodeURIComponent(date)}`),
    // Fonction secondaire : une erreur masque simplement les créneaux.
    retry: false,
  });
}

function patchSlot(qc: QueryClient, slot: Pick<BatchMealSlot, 'id' | 'date'>, patch: Partial<BatchMealSlot>) {
  qc.setQueryData<PlannedSlot[]>(batchKeys.slots(slot.date), (l) => l?.map((s) => (s.id === slot.id ? { ...s, ...patch } : s)));
}

function invalidateSlots(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ['batch', 'slots'] });
  void qc.invalidateQueries({ queryKey: ['batch', 'plan'] });
}

/** « J'ai mangé ça » : crée l'entrée du journal avec la nutrition exacte de la portion. */
export function useLogSlot() {
  const qc = useQueryClient();
  // `meal` : noter dans un autre repas que celui prévu (prise supplémentaire comprise), sinon le repas du créneau.
  return useMutation<DiaryEntry, unknown, PlannedSlot & { logMeal?: MealKey }>({
    mutationFn: (slot) =>
      api<DiaryEntry>(
        'POST',
        `/api/batch/slots/${slot.id}/log`,
        slot.logMeal && slot.logMeal !== slot.meal ? ({ meal: slot.logMeal } satisfies BatchSlotLogRequest) : undefined,
      ),
    onSuccess: (entry, slot) => {
      patchSlot(qc, slot, { status: 'logged', logged_entry_id: entry.id });
      invalidateDiary(qc);
      invalidateSlots(qc);
    },
  });
}

export function useSkipSlot() {
  const qc = useQueryClient();
  return useMutation<BatchMealSlot, unknown, PlannedSlot>({
    mutationFn: (slot) => api<BatchMealSlot>('POST', `/api/batch/slots/${slot.id}/skip`),
    onSuccess: (_s, slot) => {
      patchSlot(qc, slot, { status: 'skipped' });
      invalidateSlots(qc);
    },
  });
}

// ───────────── Bibliothèque ─────────────

export function useBatchLibrary(enabled = true) {
  return useQuery<BatchRecipe[]>({
    queryKey: batchKeys.library,
    queryFn: () => api<BatchRecipe[]>('GET', '/api/batch/library'),
    enabled,
  });
}

export function useImportRecipe() {
  const qc = useQueryClient();
  return useMutation<BatchRecipe, unknown, BatchImportRequest>({
    mutationFn: (input) => api<BatchRecipe>('POST', '/api/batch/library', input),
    onSuccess: (r) => {
      qc.setQueryData<BatchRecipe[]>(batchKeys.library, (l) => (l ? [r, ...l.filter((x) => x.id !== r.id)] : l));
      void qc.invalidateQueries({ queryKey: batchKeys.library });
    },
  });
}

export function useDeleteLibraryRecipe() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/batch/library/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<BatchRecipe[]>(batchKeys.library, (l) => l?.filter((r) => r.id !== id));
      void qc.invalidateQueries({ queryKey: batchKeys.library });
    },
  });
}
