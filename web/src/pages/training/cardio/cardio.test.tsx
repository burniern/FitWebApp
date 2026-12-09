/**
 * Phase 18 : saisie du cardio en km puis en miles (stockage en mètres), records et minuteur des séries au temps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CardioSession, CardioSessionInput, CardioStats } from '@shared/types';
import { App, createQueryClient } from '../../../App';
import { cardioStore, resetStopwatchCache } from '../../../lib/cardio';
import { resetPreferences } from '../../../lib/preferences';
import { memoryKV } from '../../../lib/workoutStore';
import { bodyOf, mockApi, type Handler } from '../../../test/mockApi';
import { HoldTimer } from '../session/SetRow';

vi.mock('../../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('../../../lib/sound', async (orig) => ({ ...(await orig<typeof import('../../../lib/sound')>()), playBeep: vi.fn() }));

const PREFS = { locale: 'fr', region: 'CH', timezone: 'Europe/Zurich' } as const;
const sp = (v: string | null | undefined): string => (v ?? '').replace(/[  ]/g, ' ');

const STATS: CardioStats = {
  weeks: [{ week_start: '2026-11-30', sessions: 1, duration_s: 1800, distance_m: 5000, energy_kcal: 350 }],
  records: [
    {
      activity: 'run',
      sessions: 1,
      longest_distance: { session_id: 'r1', date: '2026-12-01', distance_m: 5000 },
      longest_duration: { session_id: 'r1', date: '2026-12-01', duration_s: 1800 },
      best_pace: { '1000': { session_id: 'r1', date: '2026-12-01', pace_s_per_km: 360 }, '5000': { session_id: 'r1', date: '2026-12-01', pace_s_per_km: 360 } },
    },
  ],
  progress: [{ session_id: 'r1', date: '2026-12-01', activity: 'run', distance_m: 5000, duration_s: 1800, pace_s_per_km: 360 }],
};

function routes(): Record<string, Handler> {
  return {
    'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
    'GET /api/health': () => ({ status: 200, body: { ok: true, version: '1', aiEnabled: false, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } } }),
    'GET /api/workouts/active': () => ({ status: 200, body: null }),
    'GET /api/cardio': () => ({ status: 200, body: [] }),
    'GET /api/cardio/stats': () => ({ status: 200, body: STATS }),
  };
}

async function enterRun(puts: CardioSessionInput[]) {
  const fetchMock = mockApi(routes());
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (/^\/api\/cardio\/[0-9a-f-]{36}$/.test(url) && init?.method === 'PUT') {
      const b = bodyOf<CardioSessionInput>(init);
      puts.push(b);
      const body: CardioSession = {
        id: url.split('/').pop()!,
        ...b,
        date: '2026-12-01',
        distance_m: b.distance_m ?? null,
        elevation_m: null,
        avg_hr: null,
        rpe: null,
        notes: null,
        met: 9.8,
        energy_kcal: 343,
        created_at: '',
        updated_at: '',
        new_records: ['distance'],
      };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return base(input, init);
  });
  window.history.pushState({}, '', '/entrainement/cardio/nouveau');
  render(<App queryClient={createQueryClient()} />);
  await screen.findByTestId('cardio-save');
  await userEvent.click(screen.getByTestId('cardio-activity-run'));
  const min = screen.getByTestId('cardio-duration-min');
  await userEvent.clear(min);
  await userEvent.type(min, '30');
  const dist = screen.getByTestId('cardio-distance');
  await userEvent.clear(dist);
  await userEvent.type(dist, '5');
}

beforeEach(async () => {
  localStorage.clear();
  resetStopwatchCache();
  await cardioStore.reset(memoryKV());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('saisie du cardio', () => {
  it('en km : allure en min/km, 5 km stockés en mètres, record annoncé', async () => {
    resetPreferences({ ...PREFS });
    const puts: CardioSessionInput[] = [];
    await enterRun(puts);
    expect(sp(screen.getByTestId('cardio-rate').textContent)).toContain('6:00 /km');
    await userEvent.click(screen.getByTestId('cardio-save'));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ activity: 'run', duration_s: 1800, distance_m: 5000 });
    // Retour à l'écran cardio : records (plus longue distance, meilleure allure sur 5 km).
    expect(await screen.findByTestId('record-distance')).toHaveTextContent(/5/);
    expect(sp(screen.getByTestId('record-pace-5000').textContent)).toContain('6:00 /km');
  });

  it('en miles : 5 mi stockés en mètres (8046,7 m), allure en min/mi', async () => {
    resetPreferences({ ...PREFS, unit_system: 'imperial' });
    const puts: CardioSessionInput[] = [];
    await enterRun(puts);
    expect(sp(screen.getByTestId('cardio-rate').textContent)).toContain('6:00 /mi');
    await userEvent.click(screen.getByTestId('cardio-save'));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]!.distance_m).toBeCloseTo(8046.7, 1);
    expect(sp((await screen.findByTestId('record-pace-5000')).textContent)).toContain('9:39 /mi');
  });

  it('options supplémentaires repliées par défaut (saisie rapide en 3 champs)', async () => {
    resetPreferences({ ...PREFS });
    await enterRun([]);
    expect(screen.queryByTestId('cardio-hr')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('cardio-more-toggle'));
    expect(screen.getByTestId('cardio-hr')).toBeInTheDocument();
    expect(screen.getByTestId('cardio-rpe-7')).toBeInTheDocument();
  });
});

describe('minuteur d’une série au temps', () => {
  it('compte à rebours, bip puis durée enregistrée ; « Arrêter » garde le temps tenu', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
    const onStop = vi.fn();
    const { unmount } = render(<HoldTimer seconds={10} onStop={onStop} />);
    fireEvent.click(screen.getByTestId('set-timer-start'));
    expect(screen.getByTestId('set-timer-remaining')).toHaveTextContent('10');
    act(() => {
      vi.advanceTimersByTime(4000);
    });
    expect(screen.getByTestId('set-timer-remaining')).toHaveTextContent('6');
    act(() => {
      vi.advanceTimersByTime(6500);
    });
    expect(onStop).toHaveBeenCalledWith(10, true);
    const { playBeep } = await import('../../../lib/sound');
    expect(playBeep).toHaveBeenCalled();
    expect(screen.getByTestId('set-timer-start')).toBeInTheDocument();

    // Arrêt manuel après 3 s.
    fireEvent.click(screen.getByTestId('set-timer-start'));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    fireEvent.click(screen.getByTestId('set-timer-stop'));
    expect(onStop).toHaveBeenLastCalledWith(3, false);
    unmount();
  });
});
