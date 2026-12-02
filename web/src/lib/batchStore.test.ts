import { describe, expect, it, vi } from 'vitest';
import type { BatchPlan } from '@shared/types';
import { ApiErrorClass } from '../api/client';
import { BATCH_QUEUE_KEY, createBatchStore } from './batchStore';
import { memoryKV } from './workoutStore';

const plan = (id = 1): BatchPlan =>
  ({
    id,
    status: 'done',
    shopping: [
      { key: 'riz', label: 'Riz', quantity: 300, unit: 'g', aisle: 'epicerie', checked: false, from_recipes: [1] },
      { key: 'lait', label: 'Lait', quantity: 500, unit: 'ml', aisle: 'cremerie_oeufs', checked: false, from_recipes: [1] },
    ],
  }) as unknown as BatchPlan;

describe('batchStore (hors ligne)', () => {
  it('garde le dernier plan et applique les coches en attente', async () => {
    const kv = memoryKV();
    const s = createBatchStore(kv);
    await s.savePlan(plan(1));
    expect(await s.loadPlan(2)).toBeNull();
    await s.enqueue({ planId: 1, key: 'riz', checked: true });
    await s.enqueue({ planId: 1, key: 'riz', checked: false });
    await s.enqueue({ planId: 1, key: 'lait', checked: true });
    expect(await s.pending()).toEqual([
      { planId: 1, key: 'riz', checked: false },
      { planId: 1, key: 'lait', checked: true },
    ]);
    const loaded = await s.loadPlan(1);
    expect(loaded?.shopping.map((i) => i.checked)).toEqual([false, true]);
  });

  it('rejoue la file : s’arrête sur erreur réseau, abandonne les 4xx', async () => {
    const kv = memoryKV();
    const s = createBatchStore(kv);
    await s.enqueue({ planId: 1, key: 'a', checked: true });
    await s.enqueue({ planId: 1, key: 'b', checked: true });
    await s.enqueue({ planId: 1, key: 'c', checked: true });

    const offline = vi.fn(async () => {
      throw new ApiErrorClass('NETWORK', 'Pas de connexion réseau');
    });
    expect(await s.flush(offline)).toBe(0);
    expect(offline).toHaveBeenCalledTimes(1);
    expect(await s.pending()).toHaveLength(3);

    const send = vi.fn(async (c: { key: string }) => {
      if (c.key === 'b') throw new ApiErrorClass('NOT_FOUND', 'Introuvable.', 404);
      return {};
    });
    expect(await s.flush(send)).toBe(2);
    expect(send).toHaveBeenCalledTimes(3);
    expect(await kv.get(BATCH_QUEUE_KEY)).toBeUndefined();
  });

  it('wipe efface plan et file', async () => {
    const kv = memoryKV();
    const s = createBatchStore(kv);
    await s.savePlan(plan(1));
    await s.enqueue({ planId: 1, key: 'riz', checked: true });
    await s.wipe();
    expect(await s.loadPlan(1)).toBeNull();
    expect(await s.pending()).toEqual([]);
  });
});
