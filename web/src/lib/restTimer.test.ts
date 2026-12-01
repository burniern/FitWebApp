import { describe, expect, it, vi } from 'vitest';
import { REST_TIMER_KEY, RestTimer, type PushApi } from './restTimer';

function memStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

function setup(start = 1_000_000) {
  let now = start;
  const storage = memStorage();
  const push = { schedule: vi.fn(async () => ({})), cancel: vi.fn(async () => undefined) } satisfies PushApi;
  const make = () => new RestTimer({ now: () => now, storage, push });
  return { timer: make(), make, storage, push, advance: (ms: number) => (now += ms), at: () => now };
}

describe('RestTimer', () => {
  it('calcule la fin à partir d’un horodatage et programme la notification push', () => {
    const { timer, push, advance, at } = setup();
    timer.start(90, 'Développé couché');
    expect(timer.getState()).toEqual({ endsAt: at() + 90_000, duration: 90, exerciseName: 'Développé couché' });
    expect(timer.remaining()).toBe(90);
    advance(30_500);
    expect(timer.remaining()).toBe(60); // arrondi supérieur
    expect(push.schedule).toHaveBeenCalledWith({ seconds: 90, exercise_name: 'Développé couché' });
  });

  it('ajuste de ±15 s et reprogramme la notification', () => {
    const { timer, push, advance } = setup();
    timer.start(60);
    advance(10_000);
    timer.adjust(15);
    expect(timer.remaining()).toBe(65);
    expect(timer.getState()?.duration).toBe(75);
    expect(push.schedule).toHaveBeenLastCalledWith({ seconds: 65 });
    timer.adjust(-15);
    timer.adjust(-15);
    expect(timer.remaining()).toBe(35);
  });

  it('un retrait qui dépasse le temps restant arrête le minuteur et annule la notification', () => {
    const { timer, push } = setup();
    timer.start(20);
    timer.adjust(-15); // 5 s restants : trop court pour une notification
    expect(timer.remaining()).toBe(5);
    expect(push.cancel).toHaveBeenCalledTimes(1);
    timer.adjust(-15);
    expect(timer.getState()).toBeNull();
    expect(push.cancel).toHaveBeenCalledTimes(2);
  });

  it('survit au rechargement (état persistant)', () => {
    const { timer, make, storage, advance } = setup();
    timer.start(120, 'Squat');
    expect(storage.raw.has(REST_TIMER_KEY)).toBe(true);
    advance(20_000);
    const reloaded = make();
    expect(reloaded.remaining()).toBe(100);
    expect(reloaded.getState()?.exerciseName).toBe('Squat');
  });

  it('« Passer » arrête le minuteur et annule la notification', () => {
    const { timer, push, storage } = setup();
    timer.start(90);
    timer.skip();
    expect(timer.getState()).toBeNull();
    expect(storage.raw.has(REST_TIMER_KEY)).toBe(false);
    expect(push.cancel).toHaveBeenCalledTimes(1);
  });

  it('détecte la fin une seule fois et annule la notification (app au premier plan)', () => {
    const { timer, push, advance } = setup();
    timer.start(30);
    advance(29_000);
    expect(timer.checkCompletion()).toBeNull();
    advance(1_500);
    const done = timer.checkCompletion();
    expect(done).toMatchObject({ duration: 30, overdueMs: 500 });
    expect(timer.checkCompletion()).toBeNull();
    expect(timer.getState()).toBeNull();
    expect(push.cancel).toHaveBeenCalledTimes(1);
  });

  it('ignore silencieusement les erreurs push', async () => {
    let now = 0;
    const push: PushApi = { schedule: () => Promise.reject(new Error('PUSH_DISABLED')), cancel: () => Promise.reject(new Error('x')) };
    const timer = new RestTimer({ now: () => now, storage: memStorage(), push });
    expect(() => timer.start(60)).not.toThrow();
    now += 1000;
    expect(() => timer.skip()).not.toThrow();
    await Promise.resolve();
  });
});
