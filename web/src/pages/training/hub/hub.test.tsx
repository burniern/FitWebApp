import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  AiFeatureStatus,
  Exercise,
  ExerciseProgress,
  ExerciseSummary,
  PersonalRecord,
  Program,
  ProgramDraft,
  ProgramGenerateRequest,
  ProgramInput,
  WorkoutTemplateInput,
} from '@shared/types';
import { App, createQueryClient } from '../../../App';
import { bodyOf, mockApi, type Handler } from '../../../test/mockApi';
import { formatNumber } from '../../../lib/format';
import { aiFeaturesFixture, meFixture } from '../../../test/accountFixtures';

vi.mock('../../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  const { cloneElement } = await import('react');
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => cloneElement(children, { width: 360, height: 220 }),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const ME: Handler = () => ({ status: 200, body: meFixture() });
const ME_AI = (program: Partial<AiFeatureStatus>): Handler => () => ({
  status: 200,
  body: meFixture({ ai_features: aiFeaturesFixture({ program }) }),
});
const HEALTH = (aiEnabled: boolean): Handler => () => ({
  status: 200,
  body: { ok: true, version: 'test', aiEnabled, exerciseImages: { total: 0, downloaded: 0, status: 'done' } },
});
const META: Handler = () => ({
  status: 200,
  body: {
    muscles: [
      { key: 'chest', label: 'Pectoraux' },
      { key: 'quadriceps', label: 'Quadriceps' },
    ],
    equipment: [{ key: 'barbell', label: 'Barre' }],
    categories: [{ key: 'strength', label: 'Force' }],
  },
});

function exercise(id: string, name: string, over: Partial<Exercise> = {}): Exercise {
  return {
    id,
    name,
    name_en: name,
    category: 'strength',
    level: 'beginner',
    force: null,
    mechanic: null,
    equipment: 'barbell',
    primary_muscles: ['chest'],
    secondary_muscles: [],
    instructions: ['Allongez-vous sur le banc.'],
    instructions_lang: 'fr',
    images: [],
    custom: false,
    ...over,
  };
}
const BENCH = exercise('Barbell_Bench_Press', 'Développé couché');
const SQUAT = exercise('Barbell_Squat', 'Squat', { primary_muscles: ['quadriceps'] });
const summary = (e: Exercise): ExerciseSummary => ({
  id: e.id,
  name: e.name,
  equipment: e.equipment,
  primary_muscles: e.primary_muscles,
  level: e.level,
  category: e.category,
  images: e.images,
  custom: e.custom,
});
const exerciseRoutes: Record<string, Handler> = {
  [`GET /api/exercises/${BENCH.id}`]: () => ({ status: 200, body: BENCH }),
  [`GET /api/exercises/${SQUAT.id}`]: () => ({ status: 200, body: SQUAT }),
  'GET /api/exercises/meta': META,
};

function program(over: Partial<Program> = {}): Program {
  return {
    id: 1,
    name: 'Full body débutant',
    description: 'Trois séances complètes par semaine.',
    source: 'builtin',
    days_per_week: 3,
    level: 'beginner',
    goal: 'general',
    days: [
      { name: 'Jour A', exercises: [{ exercise_id: BENCH.id, sets: 3, reps: '8-12', rest_s: 90 }] },
      { name: 'Jour B', exercises: [{ exercise_id: SQUAT.id, sets: 4, reps: '5', rest_s: 180 }] },
    ],
    active: false,
    next_day_index: 0,
    created_at: '2026-11-01T10:00:00.000Z',
    updated_at: '2026-11-01T10:00:00.000Z',
    ...over,
  };
}

describe('Programmes', () => {
  it('active un programme tout fait puis l’affiche sur le hub avec le prochain jour', async () => {
    let current = program();
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/health': HEALTH(false),
      ...exerciseRoutes,
      'GET /api/programs': () => ({ status: 200, body: [current] }),
      'GET /api/programs/1': () => ({ status: 200, body: current }),
      'POST /api/programs/1/activate': () => {
        current = { ...current, active: true, next_day_index: 0 };
        return { status: 200, body: current };
      },
    });
    const user = userEvent.setup();
    renderAt('/entrainement/programmes/1');

    expect(await screen.findByRole('heading', { name: 'Full body débutant' })).toBeInTheDocument();
    expect(await screen.findByText('Développé couché')).toBeInTheDocument();
    expect(screen.getAllByText('3 × 8-12 · repos 1 min 30').length).toBeGreaterThan(0);
    expect(screen.getByText('4 × 5 · repos 3 min')).toBeInTheDocument();
    // Programme tout fait : ni modification ni suppression, mais duplication possible.
    expect(screen.queryByTestId('program-edit')).not.toBeInTheDocument();
    expect(screen.queryByTestId('program-delete')).not.toBeInTheDocument();
    expect(screen.getByTestId('program-duplicate')).toBeInTheDocument();

    await user.click(screen.getByTestId('program-activate'));
    expect(await screen.findByTestId('program-deactivate')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/programs/1/activate' && i?.method === 'POST')).toBe(true);
    expect(screen.getByText('Programme actif')).toBeInTheDocument();

    window.history.pushState({}, '', '/entrainement');
    window.dispatchEvent(new PopStateEvent('popstate'));
    const startBtn = await screen.findByTestId('training-start-program-day');
    expect(startBtn).toHaveTextContent('Démarrer cette séance');
    expect(startBtn).toHaveAccessibleName('Démarrer Jour A');
    expect(within(screen.getByTestId('training-active-program')).getByText('Développé couché')).toBeInTheDocument();
    expect(screen.getByTestId('coach-propose')).toHaveAttribute('href', '/entrainement/coach');
    await user.click(screen.getByTestId('coach-own-session'));
    expect(await screen.findByTestId('training-start-empty')).toBeInTheDocument();
    expect(screen.getByTestId('training-start-template')).toBeInTheDocument();
    expect(screen.getByTestId('own-start-program-day')).toHaveTextContent('Jour A');
  });

  it('génère un programme par IA, permet de le modifier puis l’enregistre et l’active', async () => {
    const draft: ProgramDraft = {
      name: 'Force 4 jours',
      description: 'Programme haut / bas.',
      days_per_week: 4,
      level: 'intermediate',
      goal: 'strength',
      source: 'ai',
      rationale: 'Les mouvements de base sont travaillés lourds deux fois par semaine.',
      days: [
        { name: 'Haut A', exercises: [{ exercise_id: BENCH.id, sets: 5, reps: '5', rest_s: 180 }] },
        { name: 'Bas A', exercises: [{ exercise_id: SQUAT.id, sets: 5, reps: '5', rest_s: 180 }] },
      ],
    };
    let saved: ProgramInput | null = null;
    const created = program({ id: 7, source: 'ai', name: 'Force maison' });
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/health': HEALTH(true),
      ...exerciseRoutes,
      'POST /api/ai/generate-program': () => ({ status: 200, body: draft }),
      'POST /api/programs': (init) => {
        saved = bodyOf<ProgramInput>(init);
        return { status: 201, body: created };
      },
      'POST /api/programs/7/activate': () => ({ status: 200, body: { ...created, active: true } }),
      'GET /api/programs': () => ({ status: 200, body: [created] }),
      'GET /api/programs/7': () => ({ status: 200, body: { ...created, active: true } }),
    });
    const user = userEvent.setup();
    renderAt('/entrainement/programmes/generer');

    const days = await screen.findByTestId('gen-days');
    await user.clear(days);
    await user.type(days, '4');
    const minutes = screen.getByTestId('gen-minutes');
    await user.clear(minutes);
    await user.type(minutes, '75');
    await user.click(screen.getByTestId('gen-level-intermediate'));
    await user.click(screen.getByTestId('gen-goal-strength'));
    await user.click(screen.getByTestId('gen-equipment-home_dumbbells'));
    await user.type(screen.getByTestId('gen-notes'), 'Épaule fragile');
    await user.click(screen.getByTestId('gen-submit'));

    expect(await screen.findByTestId('gen-rationale')).toHaveTextContent('deux fois par semaine');
    const call = fetchMock.mock.calls.find(([u]) => String(u) === '/api/ai/generate-program');
    expect(bodyOf<ProgramGenerateRequest>(call?.[1])).toEqual({
      days_per_week: 4,
      session_minutes: 75,
      level: 'intermediate',
      goal: 'strength',
      equipment: 'home_dumbbells',
      notes: 'Épaule fragile',
    });

    // Modification du brouillon : nom, séries du premier exercice, suppression du 2e jour.
    const name = screen.getByTestId('program-name');
    await user.clear(name);
    await user.type(name, 'Force maison');
    expect(await screen.findByText('Développé couché')).toBeInTheDocument();
    const sets = screen.getAllByTestId('editor-sets')[0]!;
    await user.clear(sets);
    await user.type(sets, '4');
    await user.click(screen.getByRole('button', { name: 'Supprimer Bas A' }));
    expect(screen.getAllByTestId('program-day-editor')).toHaveLength(1);

    await user.click(screen.getByTestId('program-save'));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved).toMatchObject({
      name: 'Force maison',
      source: 'ai',
      days: [{ name: 'Haut A', exercises: [{ exercise_id: BENCH.id, sets: 4, reps: '5', rest_s: 180 }] }],
    });

    const dialog = await screen.findByRole('dialog', { name: 'Programme enregistré' });
    await user.click(within(dialog).getByTestId('program-activate'));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/programs/7/activate' && i?.method === 'POST')).toBe(true),
    );
    expect(await screen.findByTestId('program-deactivate')).toBeInTheDocument();
  });

  it('affiche un message français quand le quota de l’IA est atteint', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/health': HEALTH(true),
      'POST /api/ai/generate-program': () => ({ status: 429, body: { error: { code: 'AI_QUOTA', message: 'Quota.' } } }),
    });
    const user = userEvent.setup();
    renderAt('/entrainement/programmes/generer');
    await user.click(await screen.findByTestId('gen-submit'));
    expect(await screen.findByTestId('gen-error')).toHaveTextContent(/^Plus de programmes ce mois-ci/);
  });

  it('génération indisponible (quota) : bouton désactivé, message et alternatives', async () => {
    mockApi({
      'GET /api/auth/me': ME_AI({ available: false, reason: 'quota', used: 1, limit: 1 }),
      'GET /api/programs': () => ({ status: 200, body: [program()] }),
    });
    renderAt('/entrainement/programmes');
    expect(await screen.findByTestId('program-generate')).toBeDisabled();
    expect(screen.getByTestId('ai-unavailable')).toHaveTextContent(/Plus de programmes ce mois-ci/);
  });

  it.each([
    ['budget', /L’assistant programmes fait une pause ce mois-ci/],
    ['email_unverified', /Vérifiez votre e-mail/],
  ] as const)('page de génération indisponible (%s) : alternatives directes', async (reason, message) => {
    mockApi({ 'GET /api/auth/me': ME_AI({ available: false, reason }) });
    renderAt('/entrainement/programmes/generer');
    expect(await screen.findByTestId('ai-unavailable')).toHaveTextContent(message);
    expect(screen.getByTestId('ai-alternative-custom')).toHaveAttribute('href', '/entrainement/programmes/nouveau');
    expect(screen.getByTestId('ai-alternative-builtin')).toHaveAttribute('href', '/entrainement/programmes');
    expect(screen.queryByTestId('gen-submit')).not.toBeInTheDocument();
  });

  it('génération disponible : quota restant affiché', async () => {
    mockApi({ 'GET /api/auth/me': ME, 'GET /api/programs': () => ({ status: 200, body: [program()] }) });
    renderAt('/entrainement/programmes');
    expect(await screen.findByTestId('program-generate')).toBeEnabled();
    expect(screen.getByTestId('ai-remaining')).toHaveTextContent('1 programme restant ce mois-ci');
  });

  it('masque la génération IA quand l’IA est désactivée', async () => {
    mockApi({
      'GET /api/auth/me': ME_AI({ available: false, reason: 'disabled' }),
      'GET /api/health': HEALTH(false),
      'GET /api/programs': () => ({ status: 200, body: [program()] }),
    });
    renderAt('/entrainement/programmes');
    expect(await screen.findByTestId('program-item')).toHaveTextContent('Full body débutant');
    expect(screen.queryByTestId('program-generate')).not.toBeInTheDocument();
  });
});

describe('Modèles', () => {
  it('crée un modèle avec un exercice choisi dans le sélecteur', async () => {
    let saved: WorkoutTemplateInput | null = null;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/health': HEALTH(false),
      ...exerciseRoutes,
      'GET /api/exercises': () => ({ status: 200, body: [summary(BENCH), summary(SQUAT)] }),
      'POST /api/templates': (init) => {
        saved = bodyOf<WorkoutTemplateInput>(init);
        return {
          status: 201,
          body: { id: 3, name: 'Haut du corps', notes: null, exercises: saved.exercises, created_at: '', updated_at: '' },
        };
      },
      'GET /api/templates': () => ({ status: 200, body: [] }),
    });
    const user = userEvent.setup();
    renderAt('/entrainement/modeles/nouveau');

    await user.type(await screen.findByTestId('template-name'), 'Haut du corps');
    // Sans exercice : refus explicite.
    await user.click(screen.getByTestId('template-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ajoutez au moins un exercice.');

    await user.click(screen.getByTestId('template-add-exercise'));
    const results = await screen.findAllByTestId('picker-result');
    await user.click(results[0]!);
    expect(await screen.findByText('Développé couché')).toBeInTheDocument();
    const reps = screen.getByTestId('editor-reps');
    await user.clear(reps);
    await user.type(reps, '6-8');
    const rest = screen.getByTestId('editor-rest');
    await user.clear(rest);
    await user.type(rest, '120');

    await user.click(screen.getByTestId('template-save'));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved).toEqual({
      name: 'Haut du corps',
      notes: null,
      exercises: [{ exercise_id: BENCH.id, sets: 3, reps: '6-8', rest_s: 120 }],
      groups: [],
    });
    expect(await screen.findByRole('heading', { name: 'Mes modèles' })).toBeInTheDocument();
  });
});

describe('Records', () => {
  it('liste les records et ouvre la progression de l’exercice', async () => {
    const record: PersonalRecord = {
      exercise_id: BENCH.id,
      exercise_name: 'Développé couché',
      max_weight_kg: 82.5,
      max_weight_reps: 5,
      max_weight_date: '2026-11-20T17:00:00.000Z',
      best_e1rm_kg: 96.3,
      best_e1rm_date: '2026-11-20T17:00:00.000Z',
      best_volume_kg: 3250,
      best_volume_date: '2026-11-13T17:00:00.000Z',
    };
    const progress: ExerciseProgress = {
      exercise_id: BENCH.id,
      sessions: [
        { workout_id: 'a', date: '2026-11-13T17:00:00.000Z', best_weight_kg: 80, best_e1rm_kg: 93, volume_kg: 3250, sets: 4 },
        { workout_id: 'b', date: '2026-11-20T17:00:00.000Z', best_weight_kg: 82.5, best_e1rm_kg: 96.3, volume_kg: 3000, sets: 4 },
      ],
      records: record,
    };
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/health': HEALTH(false),
      ...exerciseRoutes,
      'GET /api/records': () => ({ status: 200, body: [record] }),
      [`GET /api/exercises/${BENCH.id}/progress`]: () => ({ status: 200, body: progress }),
      [`GET /api/exercises/${BENCH.id}/last`]: () => ({ status: 200, body: null }),
    });
    const user = userEvent.setup();
    renderAt('/progres?onglet=records');

    const item = await screen.findByTestId('records-item');
    expect(screen.getByTestId('progress-tab-records')).toHaveAttribute('aria-selected', 'true');
    expect(item).toHaveTextContent('Développé couché');
    expect(item).toHaveTextContent(`${formatNumber(82.5, 1)} kg × 5`);
    expect(item).toHaveTextContent(`${formatNumber(96.3, 1)} kg`);
    expect(item).toHaveTextContent(`${formatNumber(3250, 0)} kg`);

    await user.click(item);
    expect(await screen.findByTestId('exercise-progress-chart')).toBeInTheDocument();
    expect(screen.getByTestId('exercise-records')).toHaveTextContent('× 5');
    expect(screen.getByText('Pectoraux')).toBeInTheDocument();
    expect(screen.getByText('Jamais réalisé pour l’instant.')).toBeInTheDocument();
  });

  it('affiche un état vide sans record', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/records': () => ({ status: 200, body: [] }),
    });
    renderAt('/progres?onglet=records');
    expect(await screen.findByText('Aucun record pour l’instant')).toBeInTheDocument();
  });
});
