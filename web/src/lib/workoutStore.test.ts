import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workout, WorkoutUpsert } from '@shared/types';
import { bodyOf, mockApi, type Handler } from '../test/mockApi';
import { ACTIVE_KEY, isDirty, memoryKV, QUEUE_KEY, WorkoutStore, type ActiveSession, type KV } from './workoutStore';

const WID = '11111111-1111-4111-8111-111111111111';
const SID = '22222222-2222-4222-8222-222222222222';

function workout(p: Partial<Workout> = {}): Workout {
  return {
    id: WID,
    name: 'Push',
    status: 'active',
    started_at: '2026-12-01T09:00:00.000Z',
    ended_at: null,
    template_id: null,
    program_id: null,
    program_day_index: null,
    notes: null,
    sets: [
      {
        id: SID,
        exercise_id: 'bench',
        exercise_order: 0,
        set_index: 0,
        reps: 8,
        weight_kg: 60,
        rest_s: 90,
        done: false,
        is_warmup: false,
        completed_at: null,
      },
    ],
    updated_at: '2026-12-01T09:00:00.000Z',
    ...p,
  };
}

const session = (w: Workout = workout()): Omit<ActiveSession, 'synced_at'> => ({
  workout: w,
  exercises: { bench: { id: 'bench', name: 'Développé couché', images: [], primary_muscles: ['chest'], equipment: 'barbell' } },
  last: {},
  plan: {},
});

const NETWORK: Handler = () => {
  throw new TypeError('Failed to fetch');
};

let clock = Date.parse('2026-12-01T09:00:00.000Z');
const now = () => new Date((clock += 1000));
let online = true;

function makeStore(storage: KV = memoryKV()) {
  return new WorkoutStore({ storage, now, debounceMs: 1000, isOnline: () => online });
}

/** mockApi avec un « réseau » commutable : hors ligne → TypeError (erreur réseau). */
function server(routes: Record<string, Handler>) {
  const state = { offline: false };
  const wrapped: Record<string, Handler> = {};
  for (const [k, h] of Object.entries(routes)) wrapped[k] = (init, url) => (state.offline ? NETWORK(init, url) : h(init, url));
  const fetchMock = mockApi(wrapped);
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    if (state.offline) throw new TypeError('Failed to fetch');
    return base(input, init);
  });
  return { fetchMock, state };
}

const calls = (fetchMock: ReturnType<typeof mockApi>, method: string, path: string) =>
  fetchMock.mock.calls.filter(([u, i]) => String(u) === path && (i?.method ?? 'GET') === method);

beforeEach(() => {
  online = true;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WorkoutStore — sauvegarde et restauration', () => {
  it('sauvegarde chaque modification dans le stockage et la restaure au rechargement', async () => {
    server({ 'GET /api/workouts/active': () => ({ status: 200, body: null }), [`PUT /api/workouts/${WID}`]: () => ({ status: 200, body: workout() }) });
    const storage = memoryKV();
    const a = makeStore(storage);
    await a.init();
    a.begin(session());
    a.update((s) => ({ ...s, workout: { ...s.workout, name: 'Push lourd' } }));
    await a.settled();
    const saved = await storage.get<ActiveSession>(ACTIVE_KEY);
    expect(saved?.workout.name).toBe('Push lourd');

    const b = makeStore(storage);
    server({ 'GET /api/workouts/active': () => { throw new TypeError('offline'); } });
    await b.init();
    expect(b.getSnapshot().active?.workout.name).toBe('Push lourd');
    expect(b.getSnapshot().active?.exercises.bench?.name).toBe('Développé couché');
  });

  it('l’état local non synchronisé est prioritaire sur le serveur ; sinon le plus récent gagne', async () => {
    const storage = memoryKV();
    const local: ActiveSession = { ...session(workout({ name: 'Local', updated_at: '2026-12-01T10:00:00.000Z' })), synced_at: null };
    await storage.set(ACTIVE_KEY, local);
    const { fetchMock } = server({
      'GET /api/workouts/active': () => ({ status: 200, body: workout({ name: 'Serveur', updated_at: '2026-12-01T11:00:00.000Z' }) }),
      [`PUT /api/workouts/${WID}`]: () => ({ status: 200, body: workout() }),
    });
    const s = makeStore(storage);
    await s.init();
    expect(s.getSnapshot().active?.workout.name).toBe('Local');
    expect(bodyOf<WorkoutUpsert>(calls(fetchMock, 'PUT', `/api/workouts/${WID}`)[0]![1]).name).toBe('Local');

    // Local synchronisé mais plus ancien → la version serveur est adoptée (métadonnées conservées).
    const synced: ActiveSession = { ...local, synced_at: local.workout.updated_at };
    const storage2 = memoryKV();
    await storage2.set(ACTIVE_KEY, synced);
    const s2 = makeStore(storage2);
    await s2.init();
    expect(s2.getSnapshot().active?.workout.name).toBe('Serveur');
    expect(s2.getSnapshot().active?.exercises.bench?.name).toBe('Développé couché');
  });

  it('adopte la séance active du serveur s’il n’y a rien en local', async () => {
    server({ 'GET /api/workouts/active': () => ({ status: 200, body: workout({ name: 'Depuis le serveur' }) }) });
    const s = makeStore();
    await s.init();
    const a = s.getSnapshot().active!;
    expect(a.workout.name).toBe('Depuis le serveur');
    expect(isDirty(a)).toBe(false);
  });

  it('séance locale synchronisée mais terminée ailleurs → supprimée localement', async () => {
    const storage = memoryKV();
    const w = workout();
    await storage.set(ACTIVE_KEY, { ...session(w), synced_at: w.updated_at });
    server({
      'GET /api/workouts/active': () => ({ status: 200, body: null }),
      [`GET /api/workouts/${WID}`]: () => ({ status: 200, body: { ...w, status: 'done' } }),
    });
    const s = makeStore(storage);
    await s.init();
    expect(s.getSnapshot().active).toBeNull();
  });
});

describe('WorkoutStore — synchronisation', () => {
  it('débounce 1 s puis PUT avec l’état complet', async () => {
    vi.useFakeTimers();
    const { fetchMock } = server({ [`PUT /api/workouts/${WID}`]: () => ({ status: 200, body: workout() }) });
    const s = makeStore();
    s.begin(session());
    s.update((x) => ({ ...x, workout: { ...x.workout, notes: 'a' } }));
    s.update((x) => ({ ...x, workout: { ...x.workout, notes: 'ab' } }));
    expect(s.getSnapshot().status).toBe('pending');
    await vi.advanceTimersByTimeAsync(999);
    expect(calls(fetchMock, 'PUT', `/api/workouts/${WID}`)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await s.settled();
    const puts = calls(fetchMock, 'PUT', `/api/workouts/${WID}`);
    expect(puts).toHaveLength(1);
    expect(bodyOf<WorkoutUpsert>(puts[0]![1])).toMatchObject({ id: WID, notes: 'ab', status: 'active' });
    expect(s.getSnapshot().status).toBe('synced');
    expect(isDirty(s.getSnapshot().active!)).toBe(false);
  });

  it('hors ligne : met en file (dernier état gagnant) puis rejoue sur l’événement online', async () => {
    const received: WorkoutUpsert[] = [];
    const { fetchMock, state } = server({
      'GET /api/workouts/active': () => ({ status: 200, body: null }),
      [`PUT /api/workouts/${WID}`]: (init) => {
        received.push(bodyOf<WorkoutUpsert>(init));
        return { status: 200, body: workout() };
      },
    });
    state.offline = true;
    online = false;
    const storage = memoryKV();
    const s = makeStore(storage);
    await s.init();
    s.begin(session());
    expect(await s.flush()).toBe(false);
    s.update((x) => ({ ...x, workout: { ...x.workout, name: 'v2' } }));
    expect(await s.flush()).toBe(false);
    s.update((x) => ({ ...x, workout: { ...x.workout, name: 'v3' } }));
    await s.flush();
    await s.settled();
    expect(s.getSnapshot().queueLength).toBe(1);
    expect(s.getSnapshot().status).toBe('offline');
    expect((await storage.get<unknown[]>(QUEUE_KEY))?.length).toBe(1);
    expect(received).toHaveLength(0);

    state.offline = false;
    online = true;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(received).toHaveLength(1));
    expect(received[0]!.name).toBe('v3');
    await s.settled();
    expect(s.getSnapshot().queueLength).toBe(0);
    expect(s.getSnapshot().status).toBe('synced');
    // 3 tentatives hors ligne (échec réseau) puis un seul envoi réussi.
    expect(calls(fetchMock, 'PUT', `/api/workouts/${WID}`)).toHaveLength(4);
  });

  it('la file persistée est rejouée au démarrage suivant', async () => {
    const storage = memoryKV();
    const { state } = server({});
    state.offline = true;
    const a = makeStore(storage);
    a.begin(session());
    await a.flush();
    await a.settled();
    expect((await storage.get<unknown[]>(QUEUE_KEY))?.length).toBe(1);

    const received: WorkoutUpsert[] = [];
    server({
      'GET /api/workouts/active': () => ({ status: 200, body: null }),
      [`PUT /api/workouts/${WID}`]: (init) => {
        received.push(bodyOf<WorkoutUpsert>(init));
        return { status: 200, body: workout() };
      },
    });
    const b = makeStore(storage);
    await b.init();
    await b.settled();
    expect(received).toHaveLength(1);
    expect(b.getSnapshot().queueLength).toBe(0);
    expect(await storage.get(QUEUE_KEY)).toBeUndefined();
  });

  it('une erreur de validation (4xx) est abandonnée sans bloquer la file', async () => {
    server({ [`PUT /api/workouts/${WID}`]: () => ({ status: 400, body: { error: { code: 'VALIDATION', message: 'Nom invalide.' } } }) });
    const s = makeStore();
    s.begin(session());
    await s.flush();
    expect(s.getSnapshot().queueLength).toBe(0);
    expect(s.getSnapshot().lastError).toBe('Nom invalide.');
  });
});

describe('WorkoutStore — terminer / abandonner', () => {
  it('terminer en ligne : PUT final puis POST finish, récapitulatif avec records', async () => {
    const order: string[] = [];
    server({
      [`PUT /api/workouts/${WID}`]: (init) => {
        order.push(`PUT ${bodyOf<WorkoutUpsert>(init).status}`);
        return { status: 200, body: workout() };
      },
      [`POST /api/workouts/${WID}/finish`]: () => {
        order.push('FINISH');
        return {
          status: 200,
          body: {
            summary: { id: WID, name: 'Push', status: 'done', started_at: '', ended_at: '', duration_s: 3600, exercise_count: 1, set_count: 1, volume_kg: 480, new_records: 1 },
            records: [{ exercise_id: 'bench', exercise_name: 'Développé couché', kind: 'weight', value: 60 }],
          },
        };
      },
    });
    const s = makeStore();
    s.begin(session());
    const sum = await s.finish({ dropUndone: false });
    expect(order).toEqual(['PUT done', 'FINISH']);
    expect(sum.pending).toBe(false);
    expect(sum.response?.records).toHaveLength(1);
    expect(s.getSnapshot().active).toBeNull();
  });

  it('terminer hors ligne : marqué terminé localement, finalisation rejouée au retour du réseau', async () => {
    const order: string[] = [];
    const { state } = server({
      'GET /api/workouts/active': () => ({ status: 200, body: null }),
      [`PUT /api/workouts/${WID}`]: (init) => {
        const b = bodyOf<WorkoutUpsert>(init);
        order.push(`PUT ${b.status} ${b.sets.length}`);
        return { status: 200, body: workout() };
      },
      [`POST /api/workouts/${WID}/finish`]: () => {
        order.push('FINISH');
        return { status: 200, body: { summary: { volume_kg: 0 }, records: [] } };
      },
    });
    const storage = memoryKV();
    const s = makeStore(storage);
    await s.init();
    state.offline = true;
    s.begin(session());
    const sum = await s.finish({ dropUndone: true });
    expect(sum.pending).toBe(true);
    expect(sum.workout.status).toBe('done');
    expect(sum.workout.sets).toHaveLength(0); // série non validée supprimée
    expect(s.getSnapshot().active).toBeNull();
    await s.settled();
    expect(await storage.get(ACTIVE_KEY)).toBeUndefined();
    expect((await storage.get<Array<{ kind: string }>>(QUEUE_KEY))?.map((q) => q.kind)).toEqual(['finish']);

    state.offline = false;
    window.dispatchEvent(new Event('online'));
    await vi.waitFor(() => expect(order).toEqual(['PUT done 0', 'FINISH']));
    await s.settled();
    expect(s.getSnapshot().summary?.pending).toBe(false);
  });

  it('abandonner : DELETE (une séance jamais envoyée → 404 ignoré)', async () => {
    const { fetchMock } = server({});
    const s = makeStore();
    s.begin(session());
    await s.discard();
    expect(calls(fetchMock, 'DELETE', `/api/workouts/${WID}`)).toHaveLength(1);
    expect(calls(fetchMock, 'PUT', `/api/workouts/${WID}`)).toHaveLength(0);
    expect(s.getSnapshot().queueLength).toBe(0);
    expect(s.getSnapshot().active).toBeNull();
  });
});

describe('WorkoutStore — échec de finalisation et fermeture de la page', () => {
  it('finalisation refusée (409) : gardée en échec visible puis « Réessayer » la rejoue', async () => {
    let finishStatus = 409;
    const { fetchMock } = server({
      [`PUT /api/workouts/${WID}`]: () => ({ status: 200, body: workout() }),
      [`POST /api/workouts/${WID}/finish`]: () =>
        finishStatus === 409
          ? { status: 409, body: { error: { code: 'CONFLICT', message: 'Conflit de séries.' } } }
          : {
              status: 200,
              body: {
                summary: { id: WID, name: 'Push', status: 'done', started_at: '', ended_at: '', duration_s: 60, exercise_count: 1, set_count: 1, volume_kg: 480, new_records: 0 },
                records: [],
              },
            },
    });
    const storage = memoryKV();
    const s = makeStore(storage);
    s.begin(session());
    const sum = await s.finish({ dropUndone: false });
    expect(sum.pending).toBe(false);
    expect(sum.error).toBe('Conflit de séries.');
    expect(s.getSnapshot().queueLength).toBe(0);
    await s.settled();
    // Persisté : l'échec reste visible après rechargement.
    expect((await storage.get<{ error: string }>('workout-summary'))?.error).toBe('Conflit de séries.');

    finishStatus = 200;
    const retried = await s.retryFinish();
    expect(retried?.error).toBeNull();
    expect(retried?.pending).toBe(false);
    expect(retried?.response?.summary.volume_kg).toBe(480);
    expect(calls(fetchMock, 'POST', `/api/workouts/${WID}/finish`)).toHaveLength(2);
  });

  it('retryFinish sans échec : ne fait rien', async () => {
    const { fetchMock } = server({});
    const s = makeStore();
    expect(await s.retryFinish()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['pagehide', 'visibilitychange'] as const)(
    '%s : écrit l’état et pousse la synchro sans attendre le débounce',
    async (eventName) => {
      const { fetchMock } = server({
        'GET /api/workouts/active': () => ({ status: 200, body: null }),
        [`PUT /api/workouts/${WID}`]: () => ({ status: 200, body: workout() }),
      });
      const storage = memoryKV();
      const s = makeStore(storage);
      await s.init();
      vi.useFakeTimers();
      s.begin(session());
      s.update((x) => ({ ...x, workout: { ...x.workout, notes: 'dernière modif' } }));
      expect(calls(fetchMock, 'PUT', `/api/workouts/${WID}`)).toHaveLength(0);

      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      if (eventName === 'pagehide') window.dispatchEvent(new Event('pagehide'));
      else document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0); // aucune attente du débounce de 1 s
      await s.settled();
      visibility.mockRestore();

      // (les stores des tests précédents écoutent aussi la page : on ne garde que les envois de celui-ci)
      const puts = calls(fetchMock, 'PUT', `/api/workouts/${WID}`).filter(
        ([, i]) => bodyOf<WorkoutUpsert>(i).notes === 'dernière modif',
      );
      expect(puts).toHaveLength(1);
      expect(puts[0]![1]?.keepalive).toBe(true);
      expect(bodyOf<WorkoutUpsert>(puts[0]![1]).notes).toBe('dernière modif');
      expect((await storage.get<ActiveSession>(ACTIVE_KEY))?.workout.notes).toBe('dernière modif');
      expect(s.getSnapshot().status).toBe('synced');
      await s.reset();
    },
  );
});
