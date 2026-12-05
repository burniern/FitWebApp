/**
 * Phase 13 : séance en cours en mode salle (tablette), en unités impériales et en mode grand confort.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Exercise, LastPerformance, Workout, WorkoutUpsert } from '@shared/types';
import { App, createQueryClient } from '../../../App';
import { prepareSession } from '../../../api/workouts';
import { GYM_MODE_KEY } from '../../../lib/gymMode';
import { resetPreferences } from '../../../lib/preferences';
import { restTimer } from '../../../lib/restTimer';
import { workoutStore } from '../../../lib/workoutStore';
import { mockMatchMedia } from '../../../test/matchMedia';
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

const PREFS = { locale: 'fr', region: 'CH', timezone: 'Europe/Zurich' } as const;

function routes(): Record<string, Handler> {
  return {
    'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
    'GET /api/health': () => ({
      status: 200,
      body: { ok: true, version: '1', aiEnabled: false, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } },
    }),
    'GET /api/workouts/active': () => ({ status: 200, body: null }),
    [`GET /api/exercises/${bench.id}`]: () => ({ status: 200, body: bench }),
    [`GET /api/exercises/${bench.id}/last`]: () => ({ status: 200, body: lastBench }),
    'POST /api/push/rest-timer': () => ({ status: 200, body: { fire_at: '' } }),
    'DELETE /api/push/rest-timer': () => ({ status: 204 }),
  };
}

/** Démarre une séance « Push » (développé couché, 2 séries 8-12, dernière fois 2 × 8 à 60 kg) et ouvre l'écran. */
async function openSession(): Promise<WorkoutUpsert[]> {
  const puts: WorkoutUpsert[] = [];
  const fetchMock = mockApi(routes());
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (/^\/api\/workouts\/[0-9a-f-]{36}$/.test(url) && init?.method === 'PUT') {
      const b = bodyOf<WorkoutUpsert>(init);
      puts.push(b);
      const body: Workout = { ...b, updated_at: new Date().toISOString() };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return base(input, init);
  });
  workoutStore.begin(
    await prepareSession({ name: 'Push', template: [{ exercise_id: bench.id, sets: 2, reps: '8-12', rest_s: 120 }] }),
  );
  window.history.pushState({}, '', '/entrainement/seance');
  render(<App queryClient={createQueryClient()} />);
  await screen.findByTestId('session-name');
  return puts;
}

const lastPut = async (puts: WorkoutUpsert[]) => {
  await waitFor(() => expect(puts.length).toBeGreaterThan(0));
  return puts[puts.length - 1]!;
};

let media: ReturnType<typeof mockMatchMedia> | null = null;

beforeEach(async () => {
  restTimer.skip();
  localStorage.clear();
  await workoutStore.reset();
});
afterEach(async () => {
  await act(() => workoutStore.settled());
  media?.restore();
  media = null;
  vi.unstubAllGlobals();
});

describe('mode salle', () => {
  it('proposé sur tablette, une série à la fois en très gros, « Série faite » passe à la suivante, préférence mémorisée', async () => {
    media = mockMatchMedia({ width: 1180 });
    await openSession();

    // Proposé (pas imposé) sur tablette.
    const suggest = screen.getByTestId('gym-mode-suggest');
    expect(screen.queryByTestId('gym-mode')).not.toBeInTheDocument();
    await userEvent.click(within(suggest).getByTestId('gym-mode-suggest-accept'));

    const gym = await screen.findByTestId('gym-mode');
    expect(localStorage.getItem(GYM_MODE_KEY)).toBe('on');
    expect(within(gym).getByTestId('gym-exercise-name')).toHaveTextContent('Développé couché');
    expect(within(gym).getByTestId('gym-set-position')).toHaveTextContent('Exercice 1/1 · Série 1 sur 2');
    // Suggestion du coach pré-remplie (60 kg, 9 répétitions), saisie des répétitions réellement faites.
    expect(within(gym).getByTestId('gym-weight')).toHaveValue('60');
    expect(within(gym).getByTestId('gym-reps')).toHaveValue('9');
    expect(within(gym).getByTestId('gym-target')).toHaveTextContent('60 kg × 9');
    expect(within(gym).getByTestId('gym-prev')).toBeDisabled();

    await userEvent.click(within(gym).getByTestId('gym-weight-up'));
    expect(within(gym).getByTestId('gym-weight')).toHaveValue('62,5');
    await userEvent.click(within(gym).getByTestId('gym-reps-down'));
    expect(within(gym).getByTestId('gym-reps')).toHaveValue('8');

    // Série faite → minuteur géant + passage automatique à la série 2 (déjà pré-remplie par le coach).
    await userEvent.click(within(gym).getByTestId('gym-set-done'));
    expect(await within(gym).findByTestId('rest-timer')).toBeInTheDocument();
    expect(within(gym).getByTestId('gym-set-position')).toHaveTextContent('Série 2 sur 2');
    expect(within(gym).getByTestId('gym-weight')).toHaveValue('60');
    expect(within(gym).getByTestId('gym-next')).toBeDisabled();

    // Retour à la série 1 : marquée faite, avec les valeurs saisies.
    await userEvent.click(within(gym).getByTestId('gym-prev'));
    expect(within(gym).getByTestId('gym-set-is-done')).toBeInTheDocument();
    expect(within(gym).getByTestId('gym-reps')).toHaveValue('8');
    await userEvent.click(within(gym).getByTestId('gym-next'));
    await userEvent.click(within(gym).getByTestId('rest-timer-skip'));
    await userEvent.click(within(gym).getByTestId('gym-set-done'));
    expect(await within(gym).findByTestId('gym-all-done')).toBeInTheDocument();
    expect(within(gym).getByTestId('gym-finish')).toBeInTheDocument();

    const done = workoutStore.getSnapshot().active!.workout.sets;
    expect(done.map((s) => [s.weight_kg, s.reps, s.done])).toEqual([
      [62.5, 8, true],
      [60, 8, true],
    ]);

    // Quitter : vue normale, choix mémorisé, plus de proposition.
    await userEvent.click(within(gym).getByTestId('gym-mode-exit'));
    expect(screen.queryByTestId('gym-mode')).not.toBeInTheDocument();
    expect(localStorage.getItem(GYM_MODE_KEY)).toBe('off');
    expect(screen.queryByTestId('gym-mode-suggest')).not.toBeInTheDocument();
    expect(screen.getByTestId('gym-mode-toggle')).toBeInTheDocument();
  });

  it('sur téléphone : pas de proposition, bouton « Mode salle » disponible', async () => {
    media = mockMatchMedia({ width: 390 });
    await openSession();
    expect(screen.queryByTestId('gym-mode-suggest')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('gym-mode-toggle'));
    expect(await screen.findByTestId('gym-mode')).toBeInTheDocument();
  });
});

describe('unités impériales', () => {
  it('affiche et saisit les charges en lb (arrondi 0,5 lb), stocke en kg', async () => {
    resetPreferences({ ...PREFS, unit_system: 'imperial' });
    const puts = await openSession();
    const card = screen.getByTestId('session-exercise');
    expect(within(card).getByTestId('exercise-last')).toHaveTextContent('Dernière fois : 2 × 8 à 132,5 lb');

    const row = screen.getAllByTestId('set-row')[0]!;
    expect(within(row).getByText('Charge (lb)')).toBeInTheDocument();
    expect(within(row).getByTestId('set-weight')).toHaveValue('132,5');
    expect(within(row).getByTestId('set-target')).toHaveTextContent('132,5 lb × 9');

    // Saisie directe en livres → convertie en kg au stockage, affichage stable.
    const input = within(row).getByTestId('set-weight');
    await userEvent.clear(input);
    await userEvent.type(input, '135');
    await userEvent.tab();
    expect(input).toHaveValue('135');
    await userEvent.click(within(row).getByTestId('set-done'));
    // Synchro forcée : la synchro automatique attend 1 s sans modification (debounce du workoutStore), soit autant
    // que le délai par défaut de waitFor — sous charge, la requête arrivait après l'échéance (test instable).
    await act(() => workoutStore.flush());
    expect((await lastPut(puts)).sets[0]).toMatchObject({ weight_kg: 61.235, done: true });
    expect(within(screen.getAllByTestId('set-row')[0]!).getByTestId('set-weight')).toHaveValue('135');
    // Série suivante (pré-remplie par le coach) toujours affichée en lb.
    expect(within(screen.getAllByTestId('set-row')[1]!).getByTestId('set-weight')).toHaveValue('132,5');

    // Pas du coach calculé en kg (2,5 kg) mais affiché converti.
    expect(within(screen.getAllByTestId('set-row')[1]!).getByRole('button', { name: /Augmenter la charge de 5,5 lb/ })).toBeInTheDocument();
  });
});

describe('mode grand confort', () => {
  it('séance simplifiée : champs empilés, cible complète, pas de notes ni de suppression de série', async () => {
    resetPreferences({ ...PREFS, comfort: true });
    await openSession();
    const row = screen.getAllByTestId('set-row')[0]!;
    // Cible jamais tronquée (bug « Cible : 12 r… »).
    const target = within(row).getByTestId('set-target');
    expect(target).toHaveTextContent('Cible : 60 kg × 9');
    expect(target.className).toContain('break-words');
    expect(target.className).not.toContain('truncate');
    // Un champ par ligne : charge puis répétitions sur toute la largeur.
    const grid = within(row).getByTestId('set-weight').closest('.grid')!;
    expect(grid.className).toContain('grid-cols-1');
    // Chiffres agrandis : une seule taille de texte (sans fusion de classes, `text-xl` l'emporterait en CSS).
    const weight = within(row).getByTestId('set-weight');
    expect(weight.className).toMatch(/\btext-2xl\b/);
    expect(weight.className).not.toMatch(/(^|\s)text-xl\b/);
    // Moins d'options : pas de bascule échauffement, pas de corbeille, pas de notes.
    expect(within(row).getByTestId('set-warmup').tagName).toBe('SPAN');
    expect(within(row).queryByRole('button', { name: 'Supprimer la série' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('session-notes')).not.toBeInTheDocument();
    // Validation toujours possible avec un gros bouton.
    await userEvent.click(within(row).getByTestId('set-done'));
    expect(screen.getAllByTestId('set-row')[0]).toHaveAttribute('data-done', 'true');
  });
});
