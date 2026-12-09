/**
 * Phase 18 — objectifs différents les jours d'entraînement et les jours de repos : réglage (Profil › Objectifs),
 * badge et changement du type du jour (Aujourd'hui), historique par jour (Progrès › Nutrition).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  CyclingResponse,
  CyclingSettings,
  Dashboard,
  DayPlan,
  DayTypeInput,
  DiarySummaryDay,
  NutritionTargets,
  Profile,
} from '@shared/types';
import { DEFAULT_CYCLING, cyclingPlan } from '@shared/cycling';
import { App, createQueryClient } from '../App';
import { addDaysISO, formatNumber, todayISO } from '../lib/format';
import { bodyOf, mockApi } from '../test/mockApi';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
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

const n0 = (v: number) => formatNumber(v, 0);
const ME = () => ({ status: 200, body: { authenticated: true, onboarded: true } });
const TARGETS: NutritionTargets = { kcal: 2200, protein_g: 140, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2750 };
const PROFILE: Profile = {
  sex: 'female',
  birth_date: '1990-05-05',
  height_cm: 168,
  weight_kg: 62,
  activity_level: 'moderate',
  goal: 'maintain',
  weekly_rate_kg: 0,
  targets_mode: 'auto',
  targets: TARGETS,
  computed_targets: TARGETS,
  age: 36,
  bmr: 1400,
  tdee: 2200,
  onboarded: true,
  updated_at: '2026-12-01T08:00:00Z',
};
const PREVIEW = { age: 36, bmr: 1400, tdee: 2200, targets: TARGETS, warnings: [] };

function cyclingResponse(settings: CyclingSettings, programDays: number | null = null): CyclingResponse {
  const days = settings.training_days_source === 'program' && programDays ? programDays : settings.training_days_per_week;
  return { settings, program_days_per_week: programDays, plan: cyclingPlan(TARGETS, settings, days) };
}

describe('Profil › Objectifs : réglage des jours d’entraînement', () => {
  it('désactivé par défaut ; activé : aperçu entraînement / repos / moyenne, puis enregistrement', async () => {
    let saved: CyclingSettings | null = null;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/profile': () => ({ status: 200, body: { profile: PROFILE } }),
      'POST /api/profile/preview': () => ({ status: 200, body: PREVIEW }),
      'PUT /api/profile': () => ({ status: 200, body: { profile: PROFILE } }),
      'GET /api/cycling': () => ({ status: 200, body: cyclingResponse(DEFAULT_CYCLING, 4) }),
      'PUT /api/cycling': (init) => {
        saved = bodyOf<CyclingSettings>(init);
        return { status: 200, body: cyclingResponse(saved, 4) };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/objectifs');
    const toggle = await screen.findByTestId('cycling-enabled');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('cycling-fields')).toHaveTextContent('sans changer le total de la semaine');
    expect(screen.queryByTestId('cycling-training')).toBeNull();

    await user.click(toggle);
    // Programme suivi : 4 séances par semaine.
    expect(screen.getByTestId('cycling-program-days')).toHaveTextContent('4 séances par semaine');
    const plan = cyclingPlan(TARGETS, { ...DEFAULT_CYCLING }, 4);
    expect(screen.getByTestId('cycling-training-kcal')).toHaveTextContent(`${n0(plan.training.kcal)} kcal`);
    expect(screen.getByTestId('cycling-rest-kcal')).toHaveTextContent(`${n0(plan.rest.kcal)} kcal`);
    expect(screen.getByTestId('cycling-average-kcal')).toHaveTextContent(`${n0(2200)} kcal`);

    // Saisie du nombre de jours et écart personnalisé.
    await user.click(screen.getByTestId('cycling-source-manual'));
    await user.click(screen.getByTestId('cycling-days-2'));
    await user.click(screen.getByTestId('cycling-gap-custom'));
    const gap = screen.getByTestId('cycling-gap-kcal');
    await user.clear(gap);
    await user.type(gap, '350');
    await user.click(screen.getByTestId('cycling-split-proportional'));
    const custom = cyclingPlan(TARGETS, { ...DEFAULT_CYCLING, gap_mode: 'custom', gap_kcal: 350, split: 'proportional' }, 2);
    expect(screen.getByTestId('cycling-rest-kcal')).toHaveTextContent(`${n0(custom.rest.kcal)} kcal`);
    expect(screen.getByTestId('cycling-fields')).toHaveTextContent('Avec 2 jours d’entraînement par semaine');

    await user.click(screen.getByTestId('profile-save'));
    await waitFor(() => expect(window.location.pathname).toBe('/profil'));
    expect(saved).toEqual({
      enabled: true,
      gap_mode: 'custom',
      gap_kcal: 350,
      split: 'proportional',
      training_days_source: 'manual',
      training_days_per_week: 2,
    });
  });

  it('réglage inchangé : aucun appel PUT /api/cycling ; borne de sécurité signalée', async () => {
    const put = vi.fn();
    const settings: CyclingSettings = { ...DEFAULT_CYCLING, enabled: true, gap_mode: 'custom', gap_kcal: 1500, training_days_source: 'manual', training_days_per_week: 6 };
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/profile': () => ({ status: 200, body: { profile: PROFILE } }),
      'POST /api/profile/preview': () => ({ status: 200, body: PREVIEW }),
      'PUT /api/profile': () => ({ status: 200, body: { profile: PROFILE } }),
      'GET /api/cycling': () => ({ status: 200, body: cyclingResponse(settings) }),
      'PUT /api/cycling': () => {
        put();
        return { status: 200, body: cyclingResponse(settings) };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/objectifs');
    expect(await screen.findByTestId('cycling-limited')).toHaveTextContent(`au moins ${n0(1200)} kcal`);
    await user.click(screen.getByTestId('profile-save'));
    await waitFor(() => expect(window.location.pathname).toBe('/profil'));
    expect(put).not.toHaveBeenCalled();
  });
});

function dashboard(plan: DayPlan): Dashboard {
  return {
    date: todayISO(),
    targets: plan.targets,
    totals: { kcal: 800, protein_g: 40, carbs_g: 90, fat_g: 30, fiber_g: 10, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {}, water_ml: 0 },
    by_meal: {} as Dashboard['by_meal'],
    latest_weight: null,
    weight_trend_7d_kg: null,
    active_workout: null,
    next_program_day: null,
    workouts_this_week: 1,
    training_day: plan.detected === 'training',
    day_plan: plan,
    cardio: { sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 },
  };
}

describe('Aujourd’hui : type du jour', () => {
  const plan = cyclingPlan(TARGETS, DEFAULT_CYCLING, 3);
  const training: DayPlan = { date: todayISO(), type: 'training', source: 'workout', detected: 'training', cycling: true, targets: plan.training };

  it('badge « Jour d’entraînement » avec l’objectif du jour ; forcer « repos » puis revenir à la détection', async () => {
    let current = training;
    const sent: DayTypeInput[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({ status: 200, body: dashboard(current) }),
      'PUT /api/cycling/day': (init) => {
        const input = bodyOf<DayTypeInput>(init);
        sent.push(input);
        current =
          input.type === 'auto'
            ? training
            : { ...training, type: input.type, source: 'manual', targets: input.type === 'rest' ? plan.rest : plan.training };
        return { status: 200, body: current };
      },
    });
    const user = userEvent.setup();
    renderAt('/');
    const badge = await screen.findByTestId('day-type');
    expect(badge).toHaveAttribute('data-day-type', 'training');
    expect(screen.getByTestId('day-type-label')).toHaveTextContent('Jour d’entraînement');
    expect(screen.getByTestId('day-type-target')).toHaveTextContent(`${n0(plan.training.kcal)} kcal`);
    expect(badge).toHaveTextContent('Séance du jour');
    expect(screen.getByTestId('targets-kcal')).toHaveTextContent(n0(plan.training.kcal));

    await user.click(screen.getByTestId('day-type-switch'));
    await waitFor(() => expect(screen.getByTestId('day-type')).toHaveAttribute('data-day-type', 'rest'));
    expect(sent[0]).toEqual({ date: todayISO(), type: 'rest' });
    expect(screen.getByTestId('day-type')).toHaveTextContent('Choisi par vous');
    expect(screen.getByTestId('targets-kcal')).toHaveTextContent(n0(plan.rest.kcal));

    // Revenir au type détecté efface le choix manuel.
    await user.click(screen.getByTestId('day-type-switch'));
    await waitFor(() => expect(screen.getByTestId('day-type')).toHaveAttribute('data-day-type', 'training'));
    expect(sent[1]).toEqual({ date: todayISO(), type: 'auto' });
  });

  it('réglage désactivé : pas de badge', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({ status: 200, body: dashboard({ ...training, cycling: false, targets: TARGETS }) }),
    });
    renderAt('/');
    expect(await screen.findByTestId('targets-kcal')).toHaveTextContent(n0(2200));
    expect(screen.queryByTestId('day-type')).toBeNull();
  });
});

describe('Progrès › Nutrition : objectif de chaque jour', () => {
  it('jours dans l’objectif calculés avec l’objectif du jour (entraînement ou repos)', async () => {
    const today = todayISO();
    const plan = cyclingPlan(TARGETS, DEFAULT_CYCLING, 3);
    const day = (offset: number, type: 'training' | 'rest'): DayPlan => ({
      date: addDaysISO(today, offset),
      type,
      source: type === 'training' ? 'workout' : 'none',
      detected: type,
      cycling: true,
      targets: type === 'training' ? plan.training : plan.rest,
    });
    const plans = [-6, -5, -4, -3, -2, -1, 0].map((o) => day(o, o === -2 || o === 0 ? 'training' : 'rest'));
    // Jour d'entraînement à l'objectif « entraînement », jour de repos à l'objectif « repos » : 2 jours sur 3.
    const summary: DiarySummaryDay[] = [
      { date: addDaysISO(today, -2), kcal: plan.training.kcal, protein_g: 100, carbs_g: 250, fat_g: 70, water_ml: 0 },
      { date: addDaysISO(today, -1), kcal: plan.rest.kcal, protein_g: 100, carbs_g: 200, fat_g: 70, water_ml: 0 },
      { date: today, kcal: plan.rest.kcal * 0.8, protein_g: 80, carbs_g: 150, fat_g: 60, water_ml: 0 },
    ];
    const daysUrls: string[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/profile': () => ({ status: 200, body: { profile: PROFILE } }),
      'GET /api/weights': () => ({ status: 200, body: [] }),
      'GET /api/diary/summary': () => ({ status: 200, body: summary }),
      'GET /api/cycling': () => ({ status: 200, body: cyclingResponse({ ...DEFAULT_CYCLING, enabled: true }) }),
      'GET /api/cycling/days': (_init, url) => {
        daysUrls.push(url);
        return { status: 200, body: plans };
      },
    });
    const user = userEvent.setup();
    renderAt('/progres');
    await user.click(await screen.findByTestId('progress-tab-nutrition'));
    expect(await screen.findByTestId('nutrition-legend-cycling')).toBeInTheDocument();
    expect(screen.getByTestId('nutrition-on-target')).toHaveTextContent('2');
    expect(screen.getByTestId('nutrition-training-days')).toHaveTextContent('2 jours d’entraînement');
    expect(daysUrls[0]).toBe(`/api/cycling/days?from=${addDaysISO(today, -6)}&to=${today}`);
  });
});
