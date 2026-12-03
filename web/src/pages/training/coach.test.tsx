import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CoachSessionRequest,
  CoachSessionResponse,
  CoachSuggestion,
  Exercise,
  ExerciseHistoryPage,
  ExerciseProgress,
  ExerciseSummary,
  ExerciseTarget,
  FinishWorkoutResponse,
  GymEquipment,
  GymEquipmentInput,
  GymLocation,
  LastPerformance,
  Workout,
  WorkoutSet,
  WorkoutUpsert,
} from '@shared/types';
import { App, createQueryClient } from '../../App';
import { prepareSession } from '../../api/workouts';
import { localSuggestion } from '../../lib/coach';
import { resetCoachCache, saveGear, saveLast } from '../../lib/coachCache';
import { restTimer } from '../../lib/restTimer';
import { workoutStore, type ActiveSession } from '../../lib/workoutStore';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  const { cloneElement } = await import('react');
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => cloneElement(children, { width: 360, height: 220 }),
  };
});

const T = '2026-12-01T10:00:00.000Z';

function equipment(id: number, name: string, cfg: Record<string, unknown>, exerciseIds: string[] = []): GymEquipment {
  return { id, location_id: 1, name, exercise_ids: exerciseIds, created_at: T, updated_at: T, ...cfg } as GymEquipment;
}
const DUMBBELLS = equipment(11, 'Haltères', { kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24] });
const MACHINE = equipment(12, 'Presse Technogym', { kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 140, micro_kg: null }, ['Leg_Press']);
const BAR = equipment(13, 'Barre olympique', {
  kind: 'barbell',
  bar_kg: 20,
  plates_kg: [
    { kg: 20, pairs: 2 },
    { kg: 10, pairs: 1 },
    { kg: 5, pairs: 1 },
    { kg: 2.5, pairs: 1 },
    { kg: 1.25, pairs: 1 },
  ],
});
const SALLE: GymLocation = { id: 1, name: 'Salle', is_default: true, equipment: [DUMBBELLS, MACHINE, BAR], created_at: T, updated_at: T };

function summary(id: string, name: string, equipmentKey: string | null, muscles: string[]): ExerciseSummary {
  return { id, name, equipment: equipmentKey, primary_muscles: muscles, level: 'beginner', category: 'strength', images: [], custom: false };
}
const BENCH = summary('Barbell_Bench_Press', 'Développé couché', 'barbell', ['chest']);
const CURL = summary('Dumbbell_Curl', 'Curl haltères', 'dumbbell', ['biceps']);
const PRESS = summary('Leg_Press', 'Presse à cuisses', 'machine', ['quadriceps']);
const ROW = summary('Bent_Over_Row', 'Rowing barre', 'barbell', ['middle back']);

const full = (e: ExerciseSummary): Exercise => ({
  ...e,
  name_en: e.name,
  force: null,
  mechanic: 'compound',
  secondary_muscles: [],
  instructions: [],
  instructions_lang: 'fr',
});

const lastOf = (sets: Array<[number, number]>, equipmentId: number | null): LastPerformance => ({
  workout_id: 'old',
  date: '2026-11-28T10:00:00.000Z',
  sets: sets.map(([reps, weight_kg]) => ({ reps, weight_kg, is_warmup: false, equipment_id: equipmentId })),
});
const BENCH_LAST = lastOf([[12, 60], [12, 60], [12, 60]], 13);
const benchSuggestion = (): CoachSuggestion =>
  localSuggestion({ exercise_id: BENCH.id, catalog_equipment: 'barbell', equipment: [BAR], last: BENCH_LAST, reps_text: '8-12' });

function baseRoutes(extra: Record<string, Handler> = {}): Record<string, Handler> {
  return {
    'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
    'GET /api/health': () => ({ status: 200, body: { ok: true, version: '1', aiEnabled: false, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } } }),
    'GET /api/workouts/active': () => ({ status: 200, body: null }),
    'GET /api/coach/locations': () => ({ status: 200, body: [SALLE] }),
    'GET /api/programs': () => ({ status: 200, body: [] }),
    'GET /api/exercises/meta': () => ({ status: 200, body: { muscles: [], equipment: [], categories: [] } }),
    'POST /api/push/rest-timer': () => ({ status: 200, body: { fire_at: '' } }),
    'DELETE /api/push/rest-timer': () => ({ status: 204 }),
    ...Object.fromEntries(
      [BENCH, CURL, PRESS, ROW].flatMap((e) => [
        [`GET /api/exercises/${e.id}`, () => ({ status: 200, body: full(e) })],
        [`GET /api/exercises/${e.id}/last`, () => ({ status: 200, body: e.id === BENCH.id ? BENCH_LAST : null })],
      ]),
    ),
    ...extra,
  };
}

/** `fetch` simulé + séances (PUT /api/workouts/:uuid, finish) enregistrées dans `puts`. */
function installApi(extra: Record<string, Handler> = {}) {
  const puts: WorkoutUpsert[] = [];
  const fetchMock = mockApi(baseRoutes(extra));
  const base = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (/^\/api\/workouts\/[0-9a-f-]{36}$/.test(url) && init?.method === 'PUT') {
      const b = bodyOf<WorkoutUpsert>(init);
      puts.push(b);
      return json(200, { ...b, updated_at: new Date().toISOString() } satisfies Workout);
    }
    if (/\/finish$/.test(url)) {
      const finish: FinishWorkoutResponse = {
        summary: { id: '', name: '', status: 'done', started_at: T, ended_at: T, duration_s: 600, exercise_count: 1, set_count: 3, volume_kg: 2160, new_records: 0 },
        records: [],
      };
      return json(200, finish);
    }
    return base(input, init);
  });
  return { fetchMock, puts };
}

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

beforeEach(async () => {
  restTimer.skip();
  localStorage.clear();
  resetCoachCache();
  await workoutStore.reset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

// ───────────── Séance proposée ─────────────

function coachResponse(): CoachSessionResponse {
  const sg = benchSuggestion();
  const row = localSuggestion({ exercise_id: ROW.id, catalog_equipment: 'barbell', equipment: [BAR], last: null, reps_text: '8-12' });
  const set = (exercise_id: string, order: number, i: number, s: CoachSuggestion, warm?: { weight_kg: number; reps: number }): WorkoutSet => ({
    id: crypto.randomUUID(),
    exercise_id,
    exercise_order: order,
    set_index: i,
    reps: warm ? warm.reps : (s.reps[i] ?? 8),
    weight_kg: warm ? warm.weight_kg : s.weight_kg,
    rest_s: 90,
    done: false,
    is_warmup: !!warm,
    completed_at: null,
    equipment_id: s.equipment_id,
    target_reps: warm ? warm.reps : (s.reps[i] ?? 8),
    target_weight_kg: warm ? warm.weight_kg : s.weight_kg,
  });
  const warmup = [{ weight_kg: 30, reps: 8 }];
  return {
    workout: {
      id: crypto.randomUUID(),
      name: 'Séance du coach',
      status: 'active',
      started_at: T,
      ended_at: null,
      template_id: null,
      program_id: null,
      program_day_index: null,
      notes: null,
      location_id: 1,
      sets: [set(BENCH.id, 0, 0, sg, warmup[0]), set(BENCH.id, 0, 1, sg), set(BENCH.id, 0, 2, sg), set(BENCH.id, 0, 3, sg), set(ROW.id, 1, 0, row), set(ROW.id, 1, 1, row), set(ROW.id, 1, 2, row)],
    },
    exercises: [
      { exercise: BENCH, pattern: 'push', compound: true, sets: 3, rest_s: 90, warmup, suggestion: sg, why: '', why_keys: ['compound', 'practiced'], why_params: { pattern: 'push' } },
      { exercise: ROW, pattern: 'pull', compound: true, sets: 3, rest_s: 90, warmup: [], suggestion: row, why: '', why_keys: ['compound'], why_params: { pattern: 'pull' } },
    ],
    source: 'goal',
    program: null,
    goal: 'hypertrophy',
    level: 'beginner',
    comfort: false,
    location_id: 1,
    estimated_minutes: 52,
    recovering_muscles: ['quadriceps'],
    default_steps: false,
    seed: 42,
  };
}

describe('« Le coach me propose une séance »', () => {
  it('formulaire → aperçu (cibles, échauffement, pourquoi) → retrait → démarrage avec cibles et lieu', async () => {
    const response = coachResponse();
    const requests: CoachSessionRequest[] = [];
    const { puts } = installApi({
      'POST /api/coach/session': (init) => {
        requests.push(bodyOf<CoachSessionRequest>(init));
        return { status: 200, body: response };
      },
    });
    const user = userEvent.setup();
    renderAt('/entrainement');

    await user.click(await screen.findByTestId('coach-propose'));
    await user.click(await screen.findByTestId('coach-minutes-60'));
    await user.click(screen.getByTestId('coach-minutes-plus'));
    expect(screen.getByTestId('coach-minutes-value')).toHaveTextContent('65 min');
    await user.click(screen.getByTestId('coach-focus-upper'));
    await user.selectOptions(screen.getByTestId('coach-avoid-input'), 'shoulders');
    expect(screen.getByTestId('coach-avoid-chip')).toHaveTextContent('Épaules');
    await user.click(screen.getByTestId('coach-generate'));

    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toEqual({ minutes: 65, location_id: 1, avoid_muscles: ['shoulders'], focus: 'upper', comfort: false, use_program: false });

    const items = await screen.findAllByTestId('coach-exercise');
    expect(items).toHaveLength(2);
    expect(screen.getByTestId('coach-estimated')).toHaveTextContent('≈ 52 min');
    expect(screen.getByTestId('coach-recovering')).toHaveTextContent('quadriceps');
    const bench = items[0]!;
    expect(within(bench).getByTestId('coach-target')).toHaveTextContent('62,5 kg × 8, 8, 8');
    expect(within(bench).getByTestId('coach-warmup')).toHaveTextContent('Échauffement : 30 kg × 8');
    expect(bench).toHaveTextContent('Polyarticulaire (poussée) en début de séance. Déjà pratiqué : charges connues.');
    expect(bench).toHaveTextContent('Barre 20 kg + de chaque côté : 20 + 1,25');
    await user.click(within(bench).getByTestId('coach-badge'));
    expect(within(bench).getByTestId('coach-badge')).toHaveTextContent('+2,5 kg');
    expect(within(bench).getByTestId('coach-explain')).toHaveTextContent('Vous avez fait 3×12 à 60 kg la dernière fois → on monte à 62,5 kg (+2,5 kg).');
    expect(within(items[1]!).getByTestId('coach-badge')).toHaveTextContent('Première fois : série test');

    await user.click(within(items[1]!).getByTestId('coach-remove'));
    expect(screen.getAllByTestId('coach-exercise')).toHaveLength(1);

    await user.click(screen.getByTestId('coach-start'));
    expect(await screen.findByTestId('session-name')).toHaveValue('Séance du coach');
    const card = screen.getByTestId('session-exercise');
    expect(within(card).getByTestId('coach-badge')).toHaveTextContent('+2,5 kg');
    await act(() => workoutStore.flush());
    const put = puts[puts.length - 1]!;
    expect(put.id).toBe(response.workout.id);
    expect(put.location_id).toBe(1);
    expect(put.sets).toHaveLength(4);
    expect(put.sets.map((s) => [s.is_warmup, s.weight_kg, s.reps, s.target_weight_kg, s.target_reps, s.equipment_id])).toEqual([
      [true, 30, 8, 30, 8, 13],
      [false, 62.5, 8, 62.5, 8, 13],
      [false, 62.5, 8, 62.5, 8, 13],
      [false, 62.5, 8, 62.5, 8, 13],
    ]);
    await act(() => workoutStore.settled());
  });

  it('erreur du serveur : message clair, le formulaire reste utilisable', async () => {
    installApi({ 'POST /api/coach/session': () => ({ status: 503, body: { error: { code: 'INTERNAL', message: 'Service indisponible.' } } }) });
    const user = userEvent.setup();
    renderAt('/entrainement/coach');
    await user.click(await screen.findByTestId('coach-generate'));
    expect(await screen.findByTestId('coach-error')).toHaveTextContent('Service indisponible.');
    expect(screen.getByTestId('coach-generate')).toBeEnabled();
  });
});

// ───────────── Séance en cours ─────────────

function sessionWith(blocks: Array<{ ex: ExerciseSummary; eq: GymEquipment | null; weight: number; reps: number; n: number }>, coach: Record<string, CoachSuggestion> = {}): Omit<ActiveSession, 'synced_at'> {
  const sets: WorkoutSet[] = blocks.flatMap((b, order) =>
    Array.from({ length: b.n }, (_, i) => ({
      id: crypto.randomUUID(),
      exercise_id: b.ex.id,
      exercise_order: order,
      set_index: i,
      reps: b.reps,
      weight_kg: b.weight,
      rest_s: 90,
      done: false,
      is_warmup: false,
      completed_at: null,
      equipment_id: b.eq?.id ?? null,
      target_reps: b.reps,
      target_weight_kg: b.weight,
    })),
  );
  return {
    workout: {
      id: crypto.randomUUID(),
      name: 'Test',
      status: 'active',
      started_at: new Date().toISOString(),
      ended_at: null,
      template_id: null,
      program_id: null,
      program_day_index: null,
      notes: null,
      location_id: 1,
      sets,
      updated_at: new Date().toISOString(),
    },
    exercises: Object.fromEntries(blocks.map((b) => [b.ex.id, b.ex])),
    last: Object.fromEntries(blocks.map((b) => [b.ex.id, b.ex.id === BENCH.id ? BENCH_LAST : null])),
    plan: {},
    coach,
    gear: SALLE.equipment,
  };
}

const cardOf = (name: string) => screen.getAllByTestId('session-exercise').find((c) => c.getAttribute('aria-label') === name)!;

describe('séance en cours avec le coach', () => {
  it('badge et explication, stagnation, chargement de barre, sauts de charge réels (haltères 2 kg, machine 7 kg), saisie rapide des reps', async () => {
    const { fetchMock } = installApi({ 'GET /api/coach/suggestions': () => ({ status: 500, body: { error: { code: 'INTERNAL', message: 'x' } } }) });
    const sg = { ...benchSuggestion(), stagnation: true };
    workoutStore.begin(
      sessionWith(
        [
          { ex: BENCH, eq: BAR, weight: 62.5, reps: 8, n: 3 },
          { ex: CURL, eq: DUMBBELLS, weight: 20, reps: 10, n: 2 },
          { ex: PRESS, eq: MACHINE, weight: 35, reps: 12, n: 2 },
        ],
        { [BENCH.id]: sg },
      ),
    );
    const user = userEvent.setup();
    renderAt('/entrainement/seance');
    await screen.findByTestId('session-name');

    // Badge du coach → explication au toucher.
    const bench = cardOf('Développé couché');
    expect(within(bench).queryByTestId('coach-explain')).not.toBeInTheDocument();
    await user.click(within(bench).getByTestId('coach-badge'));
    expect(within(bench).getByTestId('coach-explain')).toHaveTextContent('on monte à 62,5 kg (+2,5 kg)');

    // Stagnation : conseils, lien vers les objectifs protéines.
    await user.click(within(bench).getByTestId('stagnation-badge'));
    const tips = await screen.findByTestId('stagnation-tips');
    expect(tips).toHaveTextContent('Sommeil');
    expect(within(tips).getByRole('link', { name: 'Vérifier mes objectifs' })).toHaveAttribute('href', '/profil/objectifs');
    await user.click(screen.getByRole('button', { name: 'Compris' }));

    // Barre : chargement par côté.
    expect(within(bench).getByTestId('equipment-select')).toHaveValue('13');
    expect(within(bench).getByTestId('plate-loading')).toHaveTextContent('Barre 20 kg + de chaque côté : 20 + 1,25');
    let benchRow = within(bench).getAllByTestId('set-row')[0]!;
    expect(within(benchRow).getByTestId('set-target')).toHaveTextContent('Cible : 62,5 kg × 8');
    await user.click(within(benchRow).getByTestId('set-weight-up'));
    // Palier suivant réalisable avec ces disques : 65 kg (20 + 2,5 par côté), pas 63,75.
    expect(within(benchRow).getByTestId('set-weight')).toHaveValue('65');
    expect(within(bench).getByTestId('plate-loading')).toHaveTextContent('Chargement pour 65 kg : Barre 20 kg + de chaque côté : 20 + 2,5');

    // Haltères : 20 → 22 → 20 → 18 (palier de la liste, pas ±2,5).
    const curlRow = within(cardOf('Curl haltères')).getAllByTestId('set-row')[0]!;
    expect(within(curlRow).getByTestId('set-weight-up')).toHaveAccessibleName('Augmenter la charge de 2 kg');
    await user.click(within(curlRow).getByTestId('set-weight-up'));
    expect(within(curlRow).getByTestId('set-weight')).toHaveValue('22');
    await user.click(within(curlRow).getByTestId('set-weight-down'));
    await user.click(within(curlRow).getByTestId('set-weight-down'));
    expect(within(curlRow).getByTestId('set-weight')).toHaveValue('18');

    // Machine au pas de 7 kg.
    const pressRow = within(cardOf('Presse à cuisses')).getAllByTestId('set-row')[0]!;
    await user.click(within(pressRow).getByTestId('set-weight-up'));
    expect(within(pressRow).getByTestId('set-weight')).toHaveValue('42');
    expect(within(cardOf('Presse à cuisses')).queryByTestId('plate-loading')).not.toBeInTheDocument();

    // Répétitions : cible pré-remplie, −/+ 1, validation d'un tap.
    benchRow = within(cardOf('Développé couché')).getAllByTestId('set-row')[1]!;
    expect(within(benchRow).getByTestId('set-reps')).toHaveValue('8');
    await user.click(within(benchRow).getByTestId('set-reps-up'));
    await user.click(within(benchRow).getByTestId('set-reps-up'));
    await user.click(within(benchRow).getByTestId('set-reps-down'));
    expect(within(benchRow).getByTestId('set-reps')).toHaveValue('9');
    await user.click(within(benchRow).getByTestId('set-done'));
    const saved = workoutStore.getSnapshot().active!.workout.sets.find((s) => s.exercise_id === BENCH.id && s.set_index === 1)!;
    expect(saved).toMatchObject({ done: true, reps: 9, weight_kg: 62.5, target_reps: 8, target_weight_kg: 62.5, equipment_id: 13 });

    // Équipement « non configuré » : pas standard, plus de calculateur de disques.
    await user.selectOptions(within(cardOf('Développé couché')).getByTestId('equipment-select'), 'none');
    await waitFor(() => expect(within(cardOf('Développé couché')).queryByTestId('plate-loading')).not.toBeInTheDocument());
    const undone = workoutStore.getSnapshot().active!.workout.sets.filter((s) => s.exercise_id === BENCH.id && !s.done);
    expect(undone.every((s) => s.equipment_id === null)).toBe(true);
    // Demandé au serveur avec equipment_ids=-1 (aucun équipement), repli local si erreur.
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/coach/suggestions') && String(u).includes('equipment_ids=-1'))).toBe(true);
    restTimer.skip();
    await act(() => workoutStore.settled());
  });

  it('ajout d’un exercice : suggestion du serveur appliquée (charge, reps, séries, équipement)', async () => {
    const curlSuggestion = localSuggestion({ exercise_id: CURL.id, catalog_equipment: 'dumbbell', equipment: [DUMBBELLS], last: lastOf([[12, 20], [12, 20], [12, 20]], 11), reps_text: '8-12' });
    const { fetchMock } = installApi({
      'GET /api/coach/suggestions': () => ({ status: 200, body: [curlSuggestion] }),
      'GET /api/exercises': () => ({ status: 200, body: [CURL] }),
    });
    workoutStore.begin(sessionWith([]));
    const user = userEvent.setup();
    renderAt('/entrainement/seance');
    await user.click(await screen.findByTestId('session-add-exercise'));
    await user.click(await screen.findByTestId('picker-result'));
    const card = await screen.findByTestId('session-exercise');
    expect(within(card).getByTestId('coach-badge')).toHaveTextContent('+2 kg');
    const rows = within(card).getAllByTestId('set-row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByTestId('set-weight')).toHaveValue('22');
    expect(within(rows[0]!).getByTestId('set-reps')).toHaveValue('8');
    expect(within(card).getByTestId('equipment-select')).toHaveValue('11');
    const call = fetchMock.mock.calls.find(([u]) => String(u).startsWith('/api/coach/suggestions'))!;
    expect(String(call[0])).toBe(`/api/coach/suggestions?exercise_ids=${CURL.id}&location_id=1`);
    await act(() => workoutStore.settled());
  });
});

// ───────────── Hors ligne ─────────────

describe('suggestions hors ligne', () => {
  it('calculées localement à partir du matériel et du dernier historique en cache', async () => {
    await saveGear([SALLE]);
    await saveLast(CURL.id, lastOf([[12, 20], [12, 20], [12, 20]], 11));
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('offline'))));
    const s = await prepareSession({
      name: 'Bras',
      template: [{ exercise_id: CURL.id, sets: 3, reps: '8-12', rest_s: 60 }],
      exercises: [CURL],
    });
    expect(s.workout.location_id).toBe(1);
    expect(s.last[CURL.id]?.sets).toHaveLength(3);
    expect(s.workout.sets.map((x) => [x.weight_kg, x.reps, x.target_weight_kg, x.equipment_id])).toEqual([
      [22, 8, 22, 11],
      [22, 8, 22, 11],
      [22, 8, 22, 11],
    ]);
    expect(s.coach?.[CURL.id]).toMatchObject({ change: 'increase', reason: 'increase', delta_kg: 2 });
    expect(s.gear).toHaveLength(3);
  });
});

// ───────────── Récapitulatif ─────────────

describe('récapitulatif de fin', () => {
  it('affiche le progrès et la prochaine cible par exercice', async () => {
    installApi();
    const sg = benchSuggestion(); // 62,5 kg × 8, 8, 8
    const session = sessionWith([{ ex: BENCH, eq: BAR, weight: 62.5, reps: 8, n: 3 }], { [BENCH.id]: sg });
    session.workout.sets = session.workout.sets.map((s, i) => ({ ...s, reps: [10, 9, 9][i]!, done: true, completed_at: T }));
    workoutStore.begin(session);
    await act(async () => {
      await workoutStore.finish({ dropUndone: true });
    });
    renderAt(`/entrainement/seance/${session.workout.id}/resume`);
    const next = await screen.findByTestId('summary-next-target');
    expect(next).toHaveTextContent('La prochaine fois : 62,5 kg × 11');
    expect(screen.getByTestId('summary-progress')).toHaveTextContent('+2,5 kg par rapport à la dernière fois');
  });
});

// ───────────── Mon matériel ─────────────

describe('Profil › Mon matériel', () => {
  it('lieu, haltères (générateur), barre + disques, machine', async () => {
    const posted: GymEquipmentInput[] = [];
    const locations: unknown[] = [];
    const empty: GymLocation = { ...SALLE, equipment: [] };
    const { fetchMock } = installApi({
      'GET /api/coach/locations': () => ({ status: 200, body: [empty] }),
      'GET /api/coach/links': () => ({ status: 200, body: [] }),
      'POST /api/coach/locations': (init) => {
        locations.push(bodyOf(init));
        return { status: 201, body: { ...empty, id: 2, name: 'Maison', is_default: false } };
      },
      'POST /api/coach/equipment': (init) => {
        const b = bodyOf<GymEquipmentInput>(init);
        posted.push(b);
        return { status: 201, body: { ...b, id: 50 + posted.length, exercise_ids: [], created_at: T, updated_at: T } };
      },
      'POST /api/coach/links': (init) => ({ status: 201, body: { id: 9, location_id: 1, created_at: T, ...bodyOf<object>(init) } }),
      'GET /api/exercises': () => ({ status: 200, body: [PRESS] }),
    });
    const user = userEvent.setup();
    renderAt('/profil');
    await user.click(await screen.findByTestId('profile-gear'));
    expect(await screen.findByTestId('gear-location-item')).toHaveTextContent('Salle');

    // Lieu.
    await user.click(screen.getByTestId('gear-location-add'));
    await user.type(screen.getByTestId('gear-location-name'), 'Maison');
    await user.click(screen.getByTestId('gear-save'));
    await waitFor(() => expect(locations).toEqual([{ name: 'Maison', is_default: false }]));

    // Haltères de 2 à 20 kg par 2 kg.
    await user.click(await screen.findByTestId('gear-equipment-add-dumbbells'));
    expect(screen.getByTestId('gear-dumbbell-from')).toHaveValue('2');
    await user.clear(screen.getByTestId('gear-dumbbell-to'));
    await user.type(screen.getByTestId('gear-dumbbell-to'), '20');
    await user.clear(screen.getByTestId('gear-dumbbell-step'));
    await user.type(screen.getByTestId('gear-dumbbell-step'), '2');
    expect(screen.getByTestId('gear-preview')).toHaveTextContent('(10 charges)');
    await user.type(screen.getByTestId('gear-weight-add'), '25');
    await user.click(screen.getByRole('button', { name: 'Ajouter un poids : ajouter' }));
    await user.click(screen.getByRole('button', { name: 'Retirer 4 kg' }));
    await user.click(screen.getByTestId('gear-save'));
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toEqual({ kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 6, 8, 10, 12, 14, 16, 18, 20, 25], location_id: 1, name: 'Haltères' });

    // Barre de 15 kg + disques (ajout de micro-disques de 0,5 kg).
    await user.click(await screen.findByTestId('gear-equipment-add-barbell'));
    await user.click(screen.getByTestId('gear-bar-preset-15'));
    expect(screen.getByTestId('gear-bar-weight')).toHaveValue('15');
    await user.click(screen.getByTestId('gear-plate-add'));
    const kgs = screen.getAllByTestId('gear-plate-kg');
    await user.type(kgs[kgs.length - 1]!, '0,5');
    await user.click(screen.getByTestId('gear-save'));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]).toMatchObject({ kind: 'barbell', bar_kg: 15, name: 'Barre olympique' });
    expect((posted[1] as { plates_kg: unknown[] }).plates_kg).toEqual([
      { kg: 20, pairs: 2 },
      { kg: 10, pairs: 2 },
      { kg: 5, pairs: 2 },
      { kg: 2.5, pairs: 2 },
      { kg: 1.25, pairs: 2 },
      { kg: 0.5, pairs: 1 },
    ]);

    // Machine au pas de 7 kg, associée à la presse.
    await user.click(await screen.findByTestId('gear-equipment-add-machine'));
    const name = screen.getByTestId('gear-equipment-name');
    await user.clear(name);
    await user.type(name, 'Presse Technogym');
    await user.clear(screen.getByTestId('gear-machine-step'));
    await user.type(screen.getByTestId('gear-machine-step'), '7');
    await user.clear(screen.getByTestId('gear-machine-min'));
    await user.type(screen.getByTestId('gear-machine-min'), '7');
    await user.clear(screen.getByTestId('gear-machine-max'));
    await user.type(screen.getByTestId('gear-machine-max'), '140');
    expect(screen.getByTestId('gear-preview')).toHaveTextContent('(20 charges)');
    await user.click(screen.getByTestId('gear-machine-link'));
    await user.click(await screen.findByTestId('picker-result'));
    expect(await screen.findByTestId('gear-machine-exercise')).toHaveTextContent('Presse à cuisses');
    await user.click(screen.getByTestId('gear-save'));
    await waitFor(() => expect(posted).toHaveLength(3));
    expect(posted[2]).toEqual({ kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 140, micro_kg: null, location_id: 1, name: 'Presse Technogym' });
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u, i]) => u === '/api/coach/links' && i?.method === 'POST' && bodyOf<object>(i) && JSON.stringify(bodyOf(i)) === JSON.stringify({ exercise_id: PRESS.id, equipment_id: 53 }))).toBe(true),
    );
  });
});

// ───────────── Fiche exercice ─────────────

describe('fiche exercice', () => {
  it('prochaine cible, fourchette modifiable, filtre par équipement, historique charge × répétitions', async () => {
    const target: ExerciseTarget = { exercise_id: BENCH.id, rep_min: 8, rep_max: 12, work_sets: 3, method: 'double_progression', source: 'goal', last_target: null, updated_at: null };
    const progress: ExerciseProgress = {
      exercise_id: BENCH.id,
      sessions: [{ workout_id: 'old', date: '2026-11-28T10:00:00.000Z', best_weight_kg: 60, best_e1rm_kg: 84, volume_kg: 2160, sets: 3 }],
      records: null,
    };
    const puts: unknown[] = [];
    const { fetchMock } = installApi({
      [`GET /api/coach/targets/${BENCH.id}`]: () => ({ status: 200, body: target }),
      [`PUT /api/coach/targets/${BENCH.id}`]: (init) => {
        puts.push(bodyOf(init));
        return { status: 200, body: { ...target, ...bodyOf<object>(init), source: 'custom' } };
      },
      'GET /api/coach/suggestions': () => ({ status: 200, body: [benchSuggestion()] }),
      [`GET /api/exercises/${BENCH.id}/progress`]: () => ({ status: 200, body: progress }),
      [`GET /api/exercises/${BENCH.id}/history`]: (_init, url) => {
        const before = new URL(String(url), 'http://x').searchParams.get('before');
        const session = (id: string, date: string, reps: number[], w: number) => ({
          workout_id: id,
          workout_name: 'Séance',
          date,
          location: { id: 1, name: 'Salle' },
          equipment: [{ id: 13, name: 'Barre olympique', kind: 'barbell' as const }],
          sets: [
            { set_index: 0, reps: 8, weight_kg: 30, is_warmup: true, equipment_id: 13, target_reps: null, target_weight_kg: null },
            ...reps.map((r, i) => ({ set_index: i + 1, reps: r, weight_kg: w, is_warmup: false, equipment_id: 13, target_reps: 12, target_weight_kg: w })),
          ],
        });
        const page: ExerciseHistoryPage = before
          ? { exercise_id: BENCH.id, equipment_id: null, sessions: [session('older', '2026-11-20T10:00:00.000Z', [10, 9, 8], 57.5)], next_before: null }
          : { exercise_id: BENCH.id, equipment_id: null, sessions: [session('old', '2026-11-28T10:00:00.000Z', [12, 12, 10], 60)], next_before: '2026-11-28T10:00:00.000Z' };
        return { status: 200, body: page };
      },
    });
    const user = userEvent.setup();
    renderAt(`/entrainement/exercices/${BENCH.id}`);
    expect(await screen.findByTestId('exercise-next-target')).toHaveTextContent('La prochaine fois : 62,5 kg × 8');
    expect(await screen.findByTestId('exercise-last-series')).toHaveTextContent('60 kg × 12, 12, 12');
    // Historique série par série : « 60 kg × 12, 12, 10 », lieu, équipement, échauffement, cible ; « Voir plus ».
    const history = await screen.findByTestId('exercise-history');
    expect(within(history).getByTestId('exercise-history-series')).toHaveTextContent('60 kg × 12, 12, 10');
    expect(history).toHaveTextContent('Salle · Barre olympique');
    expect(history).toHaveTextContent('Échauffement : 30 kg × 8');
    expect(history).toHaveTextContent('Cible du coach : 60 kg × 12, 12, 12');
    await user.click(screen.getByTestId('exercise-history-more'));
    await waitFor(() => expect(screen.getAllByTestId('exercise-history-series').map((e) => e.textContent)).toEqual(['60 kg × 12, 12, 10', '57,5 kg × 10, 9, 8']));
    expect(screen.queryByTestId('exercise-history-more')).not.toBeInTheDocument();

    await waitFor(() => expect(screen.getByTestId('exercise-target-min')).toHaveValue('8'));
    await user.clear(screen.getByTestId('exercise-target-min'));
    await user.type(screen.getByTestId('exercise-target-min'), '6');
    await user.clear(screen.getByTestId('exercise-target-max'));
    await user.type(screen.getByTestId('exercise-target-max'), '10');
    await user.click(screen.getByTestId('exercise-target-save'));
    await waitFor(() => expect(puts).toEqual([{ rep_min: 6, rep_max: 10, work_sets: 3 }]));
    expect(await screen.findByTestId('exercise-target-reset')).toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('exercise-equipment-filter'), '13');
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === `/api/exercises/${BENCH.id}/progress?equipment_id=13`)).toBe(true));
    expect(fetchMock.mock.calls.some(([u]) => u === `/api/exercises/${BENCH.id}/last?equipment_id=13`)).toBe(true);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => u === `/api/exercises/${BENCH.id}/history?limit=10&equipment_id=13`)).toBe(true));
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/coach/suggestions') && String(u).includes('equipment_ids=13'))).toBe(true);
  });
});
