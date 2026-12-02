import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { Exercise, FinishWorkoutResponse, LastPerformance, RestTimerRequest, Workout, WorkoutUpsert } from '@shared/types';
import { App, createQueryClient } from '../../../App';
import { prepareSession, useStartWorkout } from '../../../api/workouts';
import { ToastProvider } from '../../../components';
import { WorkoutRuntime } from '../../../components/training';
import { restTimer } from '../../../lib/restTimer';
import { workoutStore } from '../../../lib/workoutStore';
import { bodyOf, mockApi, type Handler } from '../../../test/mockApi';

vi.mock('../../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const bench: Exercise = {
  id: 'Barbell_Bench_Press',
  name: 'Développé couché',
  name_en: 'Barbell Bench Press',
  category: 'strength',
  level: 'beginner',
  force: 'push',
  mechanic: 'compound',
  equipment: 'barbell',
  primary_muscles: ['chest'],
  secondary_muscles: ['triceps'],
  instructions: ['Lie on the bench.'],
  instructions_lang: 'en',
  images: [],
  custom: false,
};

const lastBench: LastPerformance = {
  workout_id: 'old',
  date: '2026-11-25T10:00:00.000Z',
  sets: [
    { reps: 8, weight_kg: 60, is_warmup: false },
    { reps: 8, weight_kg: 60, is_warmup: false },
  ],
};

function baseRoutes(extra: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
    'GET /api/health': () => ({
      status: 200,
      body: { ok: true, version: '1', aiEnabled: false, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } },
    }),
    'GET /api/workouts/active': () => ({ status: 200, body: null }),
    [`GET /api/exercises/${bench.id}`]: () => ({ status: 200, body: bench }),
    [`GET /api/exercises/${bench.id}/last`]: () => ({ status: 200, body: lastBench }),
    'GET /api/exercises/meta': () => ({ status: 200, body: { muscles: [{ key: 'chest', label: 'Pectoraux' }], equipment: [], categories: [] } }),
    'POST /api/push/rest-timer': () => ({ status: 200, body: { fire_at: '' } }),
    'DELETE /api/push/rest-timer': () => ({ status: 204 }),
    ...extra,
  };
}

const putHandler: Handler = (init) => {
  const b = bodyOf<WorkoutUpsert>(init);
  return { status: 200, body: { ...b, updated_at: new Date().toISOString() } satisfies Workout };
};

beforeEach(async () => {
  restTimer.skip();
  localStorage.clear();
  await workoutStore.reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pré-remplissage au démarrage', () => {
  it('crée la séance depuis un modèle + la dernière fois + le coach (charge reprise, +1 rép. sur la 1re série, non validées)', async () => {
    mockApi(baseRoutes());
    const s = await prepareSession({
      name: 'Push',
      template: [{ exercise_id: bench.id, sets: 3, reps: '8-12', rest_s: 120 }],
      program_id: 4,
      program_day_index: 1,
    });
    expect(s.workout).toMatchObject({ name: 'Push', status: 'active', program_id: 4, program_day_index: 1, template_id: null });
    expect(s.workout.id).toMatch(/^[0-9a-f-]{36}$/);
    // Dernière fois 2 × 8 à 60 kg, fourchette 8-12 (suggestion calculée localement : route du coach absente).
    expect(s.workout.sets.map((x) => [x.weight_kg, x.reps, x.rest_s, x.done, x.target_reps, x.target_weight_kg])).toEqual([
      [60, 9, 120, false, 9, 60],
      [60, 8, 120, false, 8, 60],
      [60, 8, 120, false, 8, 60],
    ]);
    expect(s.coach?.[bench.id]).toMatchObject({ change: 'reps', reason: 'add_rep' });
    expect(s.exercises[bench.id]?.name).toBe('Développé couché');
    expect(s.plan[bench.id]).toEqual({ reps: '8-12', rest_s: 120 });
  });

  it('fonctionne hors ligne (sans charge pré-remplie)', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
    const s = await prepareSession({ name: 'Jambes', template: [{ exercise_id: 'squat', sets: 2, reps: '5', rest_s: 180 }] });
    expect(s.workout.sets.map((x) => [x.weight_kg, x.reps])).toEqual([
      [null, 5],
      [null, 5],
    ]);
  });
});

function Starter() {
  const { start } = useStartWorkout();
  return (
    <button type="button" onClick={() => void start({ name: 'Nouvelle séance' })}>
      Démarrer
    </button>
  );
}

describe('useStartWorkout', () => {
  it('propose de reprendre la séance déjà active au lieu d’en créer une seconde', async () => {
    mockApi(baseRoutes({ [`PUT /api/workouts/*`]: putHandler }));
    workoutStore.begin(await prepareSession({ name: 'Séance existante' }));
    const existingId = workoutStore.getSnapshot().active!.workout.id;
    render(
      <QueryClientProvider client={createQueryClient()}>
        <ToastProvider>
          <MemoryRouter initialEntries={['/depart']}>
            <Routes>
              <Route element={<WorkoutRuntime />}>
                <Route path="/depart" element={<Starter />} />
                <Route path="/entrainement/seance" element={<p>Écran séance</p>} />
              </Route>
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Démarrer' }));
    expect(await screen.findByText(/« Séance existante » est en cours/)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('resume-workout'));
    expect(await screen.findByText('Écran séance')).toBeInTheDocument();
    expect(workoutStore.getSnapshot().active?.workout.id).toBe(existingId);
  });
});

describe('écran séance', () => {
  it('valider une série démarre le minuteur, propage la charge, puis terminer affiche le récapitulatif', async () => {
    const finish: FinishWorkoutResponse = {
      summary: {
        id: '',
        name: 'Push',
        status: 'done',
        started_at: '',
        ended_at: '',
        duration_s: 1800,
        exercise_count: 1,
        set_count: 1,
        volume_kg: 500,
        new_records: 1,
      },
      records: [{ exercise_id: bench.id, exercise_name: 'Développé couché', kind: 'weight', value: 62.5 }],
    };
    const puts: WorkoutUpsert[] = [];
    const fetchMock = mockApi(
      baseRoutes({
        'POST /api/templates': () => ({ status: 201, body: {} }),
      }),
    );
    // Routes dépendant de l'identifiant (généré côté client).
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (/^\/api\/workouts\/[0-9a-f-]{36}$/.test(url) && init?.method === 'PUT') {
        puts.push(bodyOf<WorkoutUpsert>(init));
        const r = putHandler(init, url);
        return new Response(JSON.stringify(r.body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (/\/finish$/.test(url)) return new Response(JSON.stringify(finish), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return base(input, init);
    });

    const session = await prepareSession({
      name: 'Push',
      template: [{ exercise_id: bench.id, sets: 2, reps: '8-12', rest_s: 120 }],
    });
    // Deuxième série vide : doit recevoir la charge de la première.
    session.workout.sets[1] = { ...session.workout.sets[1]!, weight_kg: null, reps: null };
    workoutStore.begin(session);

    window.history.pushState({}, '', '/entrainement/seance');
    render(<App queryClient={createQueryClient()} />);

    expect(await screen.findByTestId('session-name')).toHaveValue('Push');
    expect(screen.getByTestId('session-elapsed')).toHaveTextContent(/^\d+:\d{2}$/);
    expect(screen.getByTestId('sync-status')).toBeInTheDocument();
    const card = screen.getByTestId('session-exercise');
    expect(within(card).getByText('Développé couché')).toBeInTheDocument();
    expect(within(card).getByTestId('exercise-last')).toHaveTextContent('Dernière fois : 2 × 8 à 60 kg');

    let rows = screen.getAllByTestId('set-row');
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByTestId('set-weight')).toHaveValue('60');
    expect(within(rows[0]!).getByTestId('set-reps')).toHaveValue('9');

    // +2,5 kg puis validation.
    await userEvent.click(within(rows[0]!).getByRole('button', { name: 'Augmenter la charge de 2,5 kg' }));
    expect(within(rows[0]!).getByTestId('set-weight')).toHaveValue('62,5');
    await userEvent.click(within(rows[0]!).getByTestId('set-done'));

    expect(await screen.findByTestId('rest-timer')).toBeInTheDocument();
    expect(screen.getByTestId('rest-timer-remaining')).toHaveTextContent(/^(2:00|1:59)$/);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/push/rest-timer', expect.objectContaining({ method: 'POST' })),
    );
    const pushCall = fetchMock.mock.calls.find(([u, i]) => u === '/api/push/rest-timer' && i?.method === 'POST')!;
    expect(bodyOf<RestTimerRequest>(pushCall[1])).toEqual({ seconds: 120, exercise_name: 'Développé couché' });

    rows = screen.getAllByTestId('set-row');
    expect(rows[0]).toHaveAttribute('data-done', 'true');
    expect(within(rows[1]!).getByTestId('set-weight')).toHaveValue('62,5');
    expect(within(rows[1]!).getByTestId('set-reps')).toHaveValue('9');

    // Passer le repos → annulation de la notification.
    await userEvent.click(screen.getByTestId('rest-timer-skip'));
    expect(screen.queryByTestId('rest-timer')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith('/api/push/rest-timer', expect.objectContaining({ method: 'DELETE' })),
    );

    // Ajouter une série.
    await userEvent.click(screen.getByTestId('set-add'));
    expect(screen.getAllByTestId('set-row')).toHaveLength(3);

    // Terminer (séries non validées supprimées par défaut).
    await userEvent.click(screen.getByTestId('session-finish'));
    expect(await screen.findByText('2 séries non validées.')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('finish-confirm'));

    expect(await screen.findByTestId('summary-volume')).toHaveTextContent('500 kg');
    expect(screen.getByTestId('summary-records')).toHaveTextContent('Développé couché');
    expect(screen.getByTestId('summary-records')).toHaveTextContent('Charge max');
    expect(window.location.pathname).toMatch(/^\/entrainement\/seance\/[0-9a-f-]{36}\/resume$/);
    const finalPut = puts[puts.length - 1]!;
    expect(finalPut.status).toBe('done');
    expect(finalPut.sets).toHaveLength(1);
    expect(finalPut.sets[0]).toMatchObject({ weight_kg: 62.5, reps: 9, done: true, target_reps: 9, target_weight_kg: 60 });

    // Enregistrer comme modèle.
    await userEvent.click(screen.getByTestId('summary-save-template'));
    await userEvent.click(await screen.findByTestId('template-save'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/templates', expect.objectContaining({ method: 'POST' })));
    const tplCall = fetchMock.mock.calls.find(([u, i]) => u === '/api/templates' && i?.method === 'POST')!;
    expect(bodyOf<{ exercises: unknown[] }>(tplCall[1]).exercises).toEqual([{ exercise_id: bench.id, sets: 1, reps: '8-12', rest_s: 120 }]);

    await userEvent.click(screen.getByTestId('summary-done'));
    await waitFor(() => expect(window.location.pathname).toBe('/entrainement'));
    await act(() => workoutStore.settled());
  });

  it('sans séance active : propose de démarrer une séance vide', async () => {
    mockApi(baseRoutes());
    window.history.pushState({}, '', '/entrainement/seance');
    render(<App queryClient={createQueryClient()} />);
    expect(await screen.findByText('Aucune séance en cours')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('start-empty-workout'));
    expect((await screen.findByTestId<HTMLInputElement>('session-name')).value).toMatch(/^Séance du /);
    expect(screen.getByText('Séance vide')).toBeInTheDocument();
    expect(screen.getByTestId('session-add-exercise')).toBeInTheDocument();
  });
});

describe('récapitulatif : finalisation refusée', () => {
  it('affiche l’échec avec « Réessayer », qui rejoue la finalisation', async () => {
    let finishOk = false;
    const finish: FinishWorkoutResponse = {
      summary: { id: '', name: 'Push', status: 'done', started_at: '', ended_at: '', duration_s: 60, exercise_count: 1, set_count: 1, volume_kg: 480, new_records: 1 },
      records: [{ exercise_id: bench.id, exercise_name: 'Développé couché', kind: 'weight', value: 60 }],
    };
    const fetchMock = mockApi(baseRoutes());
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const json = (status: number, body: unknown) =>
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (init?.method === 'PUT' && url.startsWith('/api/workouts/')) return json(200, putHandler(init, url).body);
      if (/\/finish$/.test(url)) {
        return finishOk
          ? json(200, finish)
          : json(409, { error: { code: 'CONFLICT', message: 'Une série porte l’identifiant d’une série d’une autre séance.' } });
      }
      return base(input, init);
    });

    workoutStore.begin(await prepareSession({ name: 'Push', template: [{ exercise_id: bench.id, sets: 1, reps: '8', rest_s: 90 }] }));
    const id = workoutStore.getSnapshot().active!.workout.id;
    await act(() => workoutStore.finish({ dropUndone: false }));

    window.history.pushState({}, '', `/entrainement/seance/${id}/resume`);
    render(<App queryClient={createQueryClient()} />);
    const alert = await screen.findByTestId('summary-error');
    expect(alert).toHaveTextContent('La séance n’a pas pu être enregistrée.');
    expect(alert).toHaveTextContent('Une série porte l’identifiant');
    expect(screen.getByTestId('summary-records')).toHaveTextContent('Les records seront calculés une fois la séance enregistrée.');

    finishOk = true;
    await userEvent.click(screen.getByTestId('summary-retry'));
    await waitFor(() => expect(screen.queryByTestId('summary-error')).not.toBeInTheDocument());
    expect(screen.getByTestId('summary-records')).toHaveTextContent('Charge max');
    expect(fetchMock.mock.calls.filter(([u]) => /\/finish$/.test(String(u)))).toHaveLength(2);
    await act(() => workoutStore.settled());
  });
});

describe('carte « Reprendre la séance »', () => {
  it('rafraîchit la durée écoulée toutes les 30 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['Date', 'setInterval', 'clearInterval'] });
    try {
      vi.setSystemTime(new Date('2026-12-01T10:05:00.000Z'));
      mockApi(baseRoutes({ [`PUT /api/workouts/*`]: putHandler }));
      const s = await prepareSession({ name: 'Push' });
      workoutStore.begin({ ...s, workout: { ...s.workout, started_at: '2026-12-01T10:00:00.000Z' } });

      window.history.pushState({}, '', '/entrainement');
      render(<App queryClient={createQueryClient()} />);
      const line = await screen.findByTestId('training-resume-elapsed');
      expect(line).toHaveTextContent('5 min');

      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(line).toHaveTextContent('5 min');
      act(() => {
        vi.advanceTimersByTime(30_000);
      });
      expect(line).toHaveTextContent('6 min');
      act(() => {
        vi.advanceTimersByTime(60 * 60_000);
      });
      expect(line).toHaveTextContent('1 h 06');
    } finally {
      vi.useRealTimers();
    }
  });
});
