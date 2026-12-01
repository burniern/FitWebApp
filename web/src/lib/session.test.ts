import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { clearLocalUserData, LAST_USER_KEY, onSessionStarted } from './session';
import { ACTIVE_KEY, memoryKV, QUEUE_KEY, SUMMARY_KEY, workoutStore } from './workoutStore';
import { REST_TIMER_KEY } from './restTimer';
import { meFixture } from '../test/accountFixtures';

function fakeCaches(names: string[]) {
  const store = new Set(names);
  const api = {
    keys: vi.fn(async () => [...store]),
    delete: vi.fn(async (n: string) => store.delete(n)),
  };
  vi.stubGlobal('caches', api);
  return { api, store };
}

describe('nettoyage des données locales', () => {
  beforeEach(() => localStorage.clear());
  afterEach(async () => {
    vi.unstubAllGlobals();
    await workoutStore.reset();
  });

  it('vide React Query, la séance en cours (IndexedDB), le minuteur et les caches api-* du service worker', async () => {
    const kv = memoryKV();
    await kv.set(ACTIVE_KEY, { workout: { id: 'w1' } });
    await kv.set(QUEUE_KEY, [{ kind: 'delete', id: 'w1' }]);
    await kv.set(SUMMARY_KEY, { workout: { id: 'w0' } });
    await workoutStore.reset(kv);
    localStorage.setItem(REST_TIMER_KEY, '{"endsAt":1}');
    const { api, store } = fakeCaches(['api-catalog', 'api-exercises', 'media', 'workbox-precache-v2']);
    const qc = new QueryClient();
    qc.setQueryData(['diary', '2026-12-01'], { secret: true });

    await clearLocalUserData(qc);

    expect(qc.getQueryData(['diary', '2026-12-01'])).toBeUndefined();
    expect(await kv.get(ACTIVE_KEY)).toBeUndefined();
    expect(await kv.get(QUEUE_KEY)).toBeUndefined();
    expect(await kv.get(SUMMARY_KEY)).toBeUndefined();
    expect(workoutStore.getSnapshot().active).toBeNull();
    expect(localStorage.getItem(REST_TIMER_KEY)).toBeNull();
    expect(api.delete).toHaveBeenCalledWith('api-catalog');
    expect(api.delete).toHaveBeenCalledWith('api-exercises');
    expect([...store].sort()).toEqual(['media', 'workbox-precache-v2']);
  });

  it('changement d’utilisateur à la connexion : données de l’ancien compte effacées', async () => {
    const kv = memoryKV();
    await kv.set(ACTIVE_KEY, { workout: { id: 'w-de-lea' } });
    await workoutStore.reset(kv);
    fakeCaches(['api-catalog']);
    localStorage.setItem(LAST_USER_KEY, '1');
    const qc = new QueryClient();
    qc.setQueryData(['profile'], { weight_kg: 60 });

    await onSessionStarted(qc, meFixture({ user: { id: 2, username: 'marc' } }), ['me']);

    expect(await kv.get(ACTIVE_KEY)).toBeUndefined();
    expect(qc.getQueryData(['profile'])).toBeUndefined();
    expect(qc.getQueryData(['me'])).toMatchObject({ user: { id: 2 } });
    expect(localStorage.getItem(LAST_USER_KEY)).toBe('2');
  });

  it('même utilisateur : la séance en cours hors ligne est conservée', async () => {
    const kv = memoryKV();
    await kv.set(ACTIVE_KEY, { workout: { id: 'w1' } });
    await workoutStore.reset(kv);
    localStorage.setItem(LAST_USER_KEY, '1');
    const qc = new QueryClient();
    await onSessionStarted(qc, meFixture(), ['me']);
    expect(await kv.get(ACTIVE_KEY)).toEqual({ workout: { id: 'w1' } });
  });
});
