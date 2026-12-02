/**
 * Batch cooking hors ligne (en magasin) : le dernier plan ouvert est conservé dans IndexedDB (idb-keyval),
 * et les coches de la liste des courses faites sans réseau sont mises en file puis rejouées
 * (`PATCH /api/batch/plans/:id/shopping/:key`) au retour du réseau. Dernière valeur gagnante par article.
 * Effacé à la déconnexion (lib/session.ts).
 */
import type { BatchPlan } from '@shared/types';
import { isApiError } from '../api/client';
import { setChecked } from './batch';
import { defaultKV, type KV } from './workoutStore';

export const BATCH_PLAN_KEY = 'batch-last-plan';
export const BATCH_QUEUE_KEY = 'batch-shopping-queue';

export interface PendingCheck {
  planId: number;
  key: string;
  checked: boolean;
}

export interface BatchStore {
  savePlan(plan: BatchPlan): Promise<void>;
  /** Dernier plan ouvert (si c'est bien `id`), coches en attente appliquées. */
  loadPlan(id: number): Promise<BatchPlan | null>;
  enqueue(check: PendingCheck): Promise<void>;
  pending(): Promise<PendingCheck[]>;
  /** Applique les coches en attente à un plan (données serveur éventuellement en retard). */
  applyPending(plan: BatchPlan): Promise<BatchPlan>;
  /**
   * Rejoue la file. Erreur réseau : on s'arrête et on garde le reste ; autre erreur (4xx) : l'élément est abandonné.
   * Retourne le nombre de coches synchronisées.
   */
  flush(send: (c: PendingCheck) => Promise<unknown>): Promise<number>;
  wipe(): Promise<void>;
}

export function createBatchStore(kv: KV = defaultKV()): BatchStore {
  let flushing: Promise<number> | null = null;

  const pending = async () => (await kv.get<PendingCheck[]>(BATCH_QUEUE_KEY)) ?? [];

  const applyTo = (plan: BatchPlan, queue: PendingCheck[]): BatchPlan => {
    let shopping = plan.shopping;
    for (const c of queue) if (c.planId === plan.id) shopping = setChecked(shopping, c.key, c.checked);
    return shopping === plan.shopping ? plan : { ...plan, shopping };
  };

  return {
    async savePlan(plan) {
      await kv.set(BATCH_PLAN_KEY, plan);
    },
    async loadPlan(id) {
      const plan = await kv.get<BatchPlan>(BATCH_PLAN_KEY);
      if (!plan || plan.id !== id) return null;
      return applyTo(plan, await pending());
    },
    async enqueue(check) {
      const queue = (await pending()).filter((c) => !(c.planId === check.planId && c.key === check.key));
      queue.push(check);
      await kv.set(BATCH_QUEUE_KEY, queue);
      const plan = await kv.get<BatchPlan>(BATCH_PLAN_KEY);
      if (plan && plan.id === check.planId) {
        await kv.set(BATCH_PLAN_KEY, { ...plan, shopping: setChecked(plan.shopping, check.key, check.checked) });
      }
    },
    pending,
    async applyPending(plan) {
      return applyTo(plan, await pending());
    },
    flush(send) {
      if (flushing) return flushing;
      flushing = (async () => {
        let synced = 0;
        try {
          for (;;) {
            const queue = await pending();
            const next = queue[0];
            if (!next) break;
            try {
              await send(next);
              synced++;
            } catch (e) {
              if (isApiError(e) && (e.code === 'NETWORK' || e.status >= 500 || e.status === 0)) break;
            }
            // Retire l'élément traité (une coche plus récente et différente du même article reste en file).
            const rest = (await pending()).filter(
              (c) => !(c.planId === next.planId && c.key === next.key && c.checked === next.checked),
            );
            if (rest.length) await kv.set(BATCH_QUEUE_KEY, rest);
            else await kv.del(BATCH_QUEUE_KEY);
          }
        } finally {
          flushing = null;
        }
        return synced;
      })();
      return flushing;
    },
    async wipe() {
      await Promise.all([kv.del(BATCH_PLAN_KEY), kv.del(BATCH_QUEUE_KEY)]);
    },
  };
}

let instance: BatchStore | null = null;

export function batchStore(): BatchStore {
  if (!instance) instance = createBatchStore();
  return instance;
}

/** Tests : remplace le stockage (ex. `memoryKV()`). */
export function resetBatchStore(kv?: KV): BatchStore {
  instance = createBatchStore(kv);
  return instance;
}
