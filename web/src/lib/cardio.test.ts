import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CardioSession, CardioSessionInput } from '@shared/types';
import { bodyOf, mockApi } from '../test/mockApi';
import {
  CARDIO_QUEUE_KEY,
  CardioStore,
  formatCardioRate,
  formatPacePerKm,
  getStopwatch,
  localCardioSession,
  resetStopwatchCache,
  splitDuration,
  stopwatch,
  stopwatchElapsed,
  STOPWATCH_KEY,
  zonedParts,
  zonedToIso,
} from './cardio';
import { displayUnit, fromDisplay, toDisplay, type UnitPreferences } from './units';
import { memoryKV } from './workoutStore';

const METRIC: UnitPreferences = { system: 'metric', energy: 'kcal' };
const IMPERIAL: UnitPreferences = { system: 'imperial', energy: 'kcal' };
const ID = '33333333-3333-4333-8333-333333333333';

describe('unités de distance et de dénivelé', () => {
  it('stocke en mètres, affiche en km ou en miles', () => {
    expect(displayUnit('distance', METRIC)).toBe('km');
    expect(displayUnit('distance', IMPERIAL)).toBe('mi');
    expect(toDisplay('distance', 10000, METRIC)).toBeCloseTo(10, 6);
    expect(toDisplay('distance', 1609.344, IMPERIAL)).toBeCloseTo(1, 6);
    expect(fromDisplay('distance', 5, IMPERIAL)).toBeCloseTo(8046.72, 2);
    expect(fromDisplay('distance', 5, METRIC)).toBeCloseTo(5000, 6);
  });

  it('dénivelé en mètres ou en pieds', () => {
    expect(displayUnit('elevation', METRIC)).toBe('m');
    expect(displayUnit('elevation', IMPERIAL)).toBe('ft');
    expect(toDisplay('elevation', 100, IMPERIAL)).toBeCloseTo(328.084, 2);
    expect(fromDisplay('elevation', 328.084, IMPERIAL)).toBeCloseTo(100, 2);
  });
});

/** Espaces insécables (affichage) → espaces simples pour les comparaisons. */
const sp = (v: string | null): string | null => (v === null ? null : v.replace(/[\u00a0\u202f]/g, ' '));

describe('allure et vitesse affichées', () => {
  it('course : min/km ou min/mi', () => {
    // 10 km en 50 min → 5:00 /km ; 8:03 /mi.
    expect(sp(formatCardioRate('run', 10000, 3000, METRIC))).toBe('5:00 /km');
    expect(sp(formatCardioRate('run', 10000, 3000, IMPERIAL))).toBe('8:03 /mi');
  });

  it('vélo : km/h ou mph', () => {
    expect(sp(formatCardioRate('ride_outdoor', 30000, 3600, METRIC))).toBe('30 km/h');
    expect(sp(formatCardioRate('ride_outdoor', 30000, 3600, IMPERIAL))).toMatch(/^18[,.]6 mph$/);
  });

  it('natation : par 100 m ou 100 yd', () => {
    expect(sp(formatCardioRate('swim', 1000, 1200, METRIC))).toBe('2:00 /100 m');
    expect(sp(formatCardioRate('swim', 1000, 1200, IMPERIAL))).toBe('1:50 /100 yd');
  });

  it('sans distance : rien', () => {
    expect(formatCardioRate('run', null, 1800, METRIC)).toBeNull();
    expect(formatCardioRate('swim', 0, 1800, METRIC)).toBeNull();
  });

  it('record d’allure stocké en s/km affiché dans l’unité choisie', () => {
    expect(sp(formatPacePerKm(300, METRIC))).toBe('5:00 /km');
    expect(sp(formatPacePerKm(300, IMPERIAL))).toBe('8:03 /mi');
  });
});

describe('dates et durées', () => {
  it('découpe une durée', () => {
    expect(splitDuration(3725)).toEqual({ h: 1, min: 2, s: 5 });
    expect(splitDuration(-4)).toEqual({ h: 0, min: 0, s: 0 });
  });

  it('date et heure dans le fuseau de l’utilisateur, aller-retour', () => {
    expect(zonedParts('2026-12-01T23:30:00.000Z', 'Europe/Zurich')).toEqual({ date: '2026-12-02', time: '00:30' });
    expect(zonedToIso('2026-12-02', '00:30', 'Europe/Zurich')).toBe('2026-12-01T23:30:00.000Z');
    // Heure d'été (UTC+2).
    expect(zonedToIso('2026-07-01', '07:15', 'Europe/Zurich')).toBe('2026-07-01T05:15:00.000Z');
    expect(zonedToIso('2026-13-01', '07:15', 'Europe/Zurich')).not.toBe('2026-13-01');
    expect(zonedToIso('n/a', '07:15')).toBeNull();
  });
});

describe('chronomètre (survit au rechargement)', () => {
  beforeEach(() => {
    localStorage.clear();
    resetStopwatchCache();
  });

  it('démarre, se met en pause, reprend et se relit depuis le stockage', () => {
    const t0 = Date.parse('2026-12-01T09:00:00.000Z');
    stopwatch.start('run', t0);
    expect(stopwatchElapsed(getStopwatch()!, t0 + 65_000)).toBe(65);
    stopwatch.pause(t0 + 60_000);
    expect(stopwatchElapsed(getStopwatch()!, t0 + 600_000)).toBe(60);
    // « Rechargement » : le cache mémoire est perdu, l'état revient de localStorage.
    resetStopwatchCache();
    const reloaded = getStopwatch()!;
    expect(reloaded.activity).toBe('run');
    expect(reloaded.started_at).toBe('2026-12-01T09:00:00.000Z');
    expect(reloaded.running_since).toBeNull();
    stopwatch.resume(t0 + 120_000);
    expect(stopwatchElapsed(getStopwatch()!, t0 + 150_000)).toBe(90);
    stopwatch.setActivity('walk');
    expect(getStopwatch()!.activity).toBe('walk');
    stopwatch.clear();
    expect(getStopwatch()).toBeNull();
    expect(localStorage.getItem(STOPWATCH_KEY)).toBeNull();
  });

  it('ignore un état corrompu', () => {
    localStorage.setItem(STOPWATCH_KEY, '{"activity":1}');
    expect(getStopwatch()).toBeNull();
  });
});

describe('file hors ligne du cardio', () => {
  const input: CardioSessionInput = { activity: 'run', started_at: '2026-12-01T07:00:00.000Z', duration_s: 1800, distance_m: 5000 };
  const local = localCardioSession(ID, input, '2026-12-01T08:00:00.000Z', 70);
  const saved: CardioSession = { ...local, new_records: ['distance'] };

  afterEach(() => {
    localStorage.clear();
  });

  it('séance locale : énergie estimée à partir du MET et du poids', () => {
    expect(local.met).toBeGreaterThan(0);
    expect(local.energy_kcal).toBe(Math.round(local.met * 70 * 0.5));
    expect(localCardioSession(ID, input, '2026-12-01T08:00:00.000Z', null).energy_kcal).toBeNull();
  });

  it('en ligne : envoi immédiat (PUT idempotent) et réponse du serveur', async () => {
    const calls: unknown[] = [];
    mockApi({
      [`PUT /api/cardio/${ID}`]: (init) => {
        calls.push(bodyOf(init));
        return { status: 200, body: saved };
      },
    });
    const store = new CardioStore(memoryKV());
    const r = await store.save(ID, input, local);
    expect(r.queued).toBe(false);
    expect(r.saved?.new_records).toEqual(['distance']);
    expect(calls).toEqual([input]);
    expect(store.getSnapshot().queueLength).toBe(0);
  });

  it('hors ligne : mise en file persistée puis rejouée une seule fois', async () => {
    const kv = memoryKV();
    let offline = true;
    let puts = 0;
    const fetchMock = mockApi({
      [`PUT /api/cardio/${ID}`]: () => {
        puts++;
        return { status: 200, body: saved };
      },
    });
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (i, init) => {
      if (offline) throw new TypeError('Failed to fetch');
      return base(i, init);
    });
    const store = new CardioStore(kv);
    const r = await store.save(ID, input, local);
    expect(r).toEqual({ saved: null, queued: true });
    expect(store.getSnapshot().pending.map((s) => s.id)).toEqual([ID]);
    expect(await kv.get(CARDIO_QUEUE_KEY)).toHaveLength(1);

    // Nouvelle instance (rechargement) : la file est relue puis rejouée au retour du réseau.
    offline = false;
    const again = new CardioStore(kv);
    let synced = 0;
    again.onSynced = () => synced++;
    await again.init();
    await again.flush();
    expect(puts).toBe(1);
    expect(synced).toBe(1);
    expect(again.getSnapshot().queueLength).toBe(0);
    expect(await kv.get(CARDIO_QUEUE_KEY)).toBeUndefined();
  });

  it('erreur définitive : la saisie est abandonnée avec un message', async () => {
    mockApi({ [`PUT /api/cardio/${ID}`]: () => ({ status: 400, body: { error: { code: 'VALIDATION', message: 'Durée invalide.' } } }) });
    const store = new CardioStore(memoryKV());
    const r = await store.save(ID, input, local);
    expect(r.queued).toBe(false);
    expect(r.saved).toBeNull();
    expect(store.getSnapshot().lastError).toBeTruthy();
  });

  it('suppression : une séance déjà supprimée (404) ne bloque pas la file', async () => {
    mockApi({});
    const store = new CardioStore(memoryKV());
    expect(await store.remove(ID)).toBe(true);
    expect(store.getSnapshot().queueLength).toBe(0);
  });
});
