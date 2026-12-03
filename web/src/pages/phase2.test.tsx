import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Profile, ProfileInput, ProfilePreview, WeightEntry, WeightInput } from '@shared/types';
import { App, createQueryClient } from '../App';
import { formatNumber, todayISO } from '../lib/format';
import { bodyOf, mockApi } from '../test/mockApi';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
// jsdom n'a pas de mise en page : taille fixe pour les graphiques.
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  const { cloneElement } = await import('react');
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      cloneElement(children, { width: 360, height: 220 }),
  };
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const TARGETS = { kcal: 1850, protein_g: 129, carbs_g: 196, fat_g: 51, fiber_g: 26, water_ml: 2250 };
const PREVIEW: ProfilePreview = {
  age: 36,
  bmr: 1390,
  tdee: 2155,
  targets: TARGETS,
  warnings: ['Rythme de perte élevé : 0,5 à 0,75 kg par semaine est plus facile à tenir.'],
};

function profileFrom(input: ProfileInput): Profile {
  return {
    ...input,
    targets: input.targets ?? TARGETS,
    computed_targets: TARGETS,
    age: 36,
    bmr: 1390,
    tdee: 2155,
    onboarded: true,
    updated_at: '2026-12-01T08:00:00Z',
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Onboarding', () => {
  it('parcours complet : 4 étapes, récapitulatif puis enregistrement', async () => {
    let profile: Profile | null = null;
    const previewBodies: unknown[] = [];
    let putBody: ProfileInput | null = null;
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: profile !== null } }),
      'GET /api/profile': () => ({ status: 200, body: { profile } }),
      'GET /api/weights': () => ({ status: 200, body: [] }),
      'GET /api/dashboard': () => ({
        status: 200,
        body: {
          date: todayISO(),
          targets: profile ? TARGETS : null,
          totals: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {}, water_ml: 0 },
          latest_weight: null,
          weight_trend_7d_kg: null,
          active_workout: null,
          next_program_day: null,
          workouts_this_week: 0,
        },
      }),
      'POST /api/profile/preview': (init) => {
        previewBodies.push(bodyOf(init));
        return { status: 200, body: PREVIEW };
      },
      'PUT /api/profile': (init) => {
        putBody = bodyOf<ProfileInput>(init);
        profile = profileFrom(putBody);
        return { status: 200, body: { profile } };
      },
    });
    const user = userEvent.setup();
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Faisons connaissance' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/bienvenue');
    expect(screen.queryByText('Continuer sans configurer')).not.toBeInTheDocument();

    // Étape 1 : validation puis saisie.
    await user.click(screen.getByTestId('onb-next'));
    expect(screen.getByText('Choisissez votre sexe (utilisé pour le calcul du métabolisme).')).toBeInTheDocument();
    expect(screen.getByText('Indiquez votre date de naissance.')).toBeInTheDocument();
    await user.click(screen.getByTestId('onb-sex-female'));
    fireEvent.change(screen.getByTestId('onb-birthdate'), { target: { value: '1990-05-10' } });
    await user.click(screen.getByTestId('onb-next'));

    // Étape 2.
    expect(screen.getByRole('heading', { level: 1, name: 'Votre gabarit' })).toBeInTheDocument();
    await user.type(screen.getByTestId('onb-height'), '20');
    await user.click(screen.getByTestId('onb-next'));
    expect(screen.getByText(/La taille doit être comprise entre 100.cm et 250.cm/)).toBeInTheDocument();
    await user.clear(screen.getByTestId('onb-height'));
    await user.type(screen.getByTestId('onb-height'), '168');
    await user.type(screen.getByTestId('onb-weight'), '64,5');
    await user.click(screen.getByTestId('onb-next'));

    // Étape 3.
    await user.click(screen.getByTestId('onb-activity-moderate'));
    expect(screen.getByTestId('onb-activity-moderate')).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('onb-next'));

    // Étape 4 : retour puis avance pour vérifier la conservation des choix.
    await user.click(screen.getByTestId('onb-back'));
    expect(screen.getByTestId('onb-activity-moderate')).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('onb-next'));
    await user.click(screen.getByTestId('onb-goal-lose'));
    expect(screen.getByTestId('onb-rate-0.5')).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByTestId('onb-rate-1'));
    await user.click(screen.getByTestId('onb-next'));

    // Récapitulatif.
    expect(await screen.findByTestId('onb-summary-kcal')).toHaveTextContent(formatNumber(1850, 0));
    expect(screen.getByText(/Rythme de perte élevé/)).toBeInTheDocument();
    expect(screen.getByText('Métabolisme de base')).toBeInTheDocument();
    expect(previewBodies[0]).toMatchObject({ sex: 'female', height_cm: 168, weight_kg: 64.5, goal: 'lose', weekly_rate_kg: 1 });

    await user.click(screen.getByTestId('onb-finish'));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    expect(putBody).toEqual({
      sex: 'female',
      birth_date: '1990-05-10',
      height_cm: 168,
      weight_kg: 64.5,
      activity_level: 'moderate',
      goal: 'lose',
      weekly_rate_kg: 1,
      targets_mode: 'auto',
    });
    // Tableau de bord rechargé avec les nouveaux objectifs.
    expect(await screen.findByTestId('dash-kcal-remaining')).toHaveTextContent(formatNumber(1850, 0));
  });
});

describe('Pesées', () => {
  it('ajoute une pesée et met à jour le dernier poids', async () => {
    let weights: WeightEntry[] = [
      { id: 1, date: '2026-11-20', weight_kg: 78.4, note: null },
      { id: 2, date: '2026-11-27', weight_kg: 77.9, note: 'matin' },
    ];
    let posted: WeightInput | null = null;
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
      'GET /api/weights': () => ({ status: 200, body: weights }),
      'POST /api/weights': (init) => {
        posted = bodyOf<WeightInput>(init);
        const entry = { id: 3, date: posted.date, weight_kg: posted.weight_kg, note: posted.note ?? null };
        weights = [...weights, entry];
        return { status: 201, body: entry };
      },
    });
    const user = userEvent.setup();
    renderAt('/progres');
    expect(await screen.findByTestId('weight-latest')).toHaveTextContent(formatNumber(77.9, 1));
    expect(screen.getByTestId('weight-list').querySelectorAll('li')).toHaveLength(2);

    await user.click(screen.getByTestId('weight-add'));
    const dialog = await screen.findByRole('dialog', { name: 'Ajouter une pesée' });
    const input = within(dialog).getByTestId('weight-input');
    // Pré-rempli avec la dernière pesée.
    expect(input).toHaveValue(formatNumber(77.9, 2));
    await user.clear(input);
    await user.click(within(dialog).getByTestId('weight-save'));
    expect(within(dialog).getByText('Indiquez votre poids.')).toBeInTheDocument();
    await user.type(input, '77,3');
    await user.type(within(dialog).getByTestId('weight-note'), 'après course');
    await user.click(within(dialog).getByTestId('weight-save'));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(posted).toEqual({ date: todayISO(), weight_kg: 77.3, note: 'après course' });
    await waitFor(() => expect(screen.getByTestId('weight-latest')).toHaveTextContent(formatNumber(77.3, 1)));
    expect(screen.getByTestId('weight-list').querySelectorAll('li')).toHaveLength(3);
  });

  it('supprime une pesée après confirmation', async () => {
    let weights: WeightEntry[] = [
      { id: 1, date: '2026-11-20', weight_kg: 78.4, note: null },
      { id: 2, date: '2026-11-27', weight_kg: 77.9, note: null },
    ];
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
      'GET /api/weights': () => ({ status: 200, body: weights }),
      'DELETE /api/weights/2': () => {
        weights = weights.filter((w) => w.id !== 2);
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderAt('/progres');
    await screen.findByTestId('weight-latest');
    await user.click(screen.getByRole('button', { name: /Supprimer la pesée du .*27 novembre/ }));
    await user.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(screen.getByTestId('weight-latest')).toHaveTextContent(formatNumber(78.4, 1)));
    expect(fetchMock).toHaveBeenCalledWith('/api/weights/2', expect.objectContaining({ method: 'DELETE' }));
  });
});

describe('Objectifs manuels', () => {
  it('affiche la répartition en % des kcal et enregistre les objectifs', async () => {
    const profile = profileFrom({
      sex: 'male',
      birth_date: '1990-01-01',
      height_cm: 180,
      weight_kg: 80,
      activity_level: 'light',
      goal: 'maintain',
      weekly_rate_kg: 0,
      targets_mode: 'auto',
    });
    let putBody: ProfileInput | null = null;
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }),
      'GET /api/profile': () => ({ status: 200, body: { profile } }),
      'POST /api/profile/preview': () => ({ status: 200, body: { ...PREVIEW, warnings: [] } }),
      'PUT /api/profile': (init) => {
        putBody = bodyOf<ProfileInput>(init);
        return { status: 200, body: { profile: profileFrom(putBody) } };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/objectifs');
    expect(await screen.findByTestId('profile-targets-kcal')).toBeInTheDocument();

    await user.click(screen.getByTestId('targets-mode-manual'));
    // Valeurs reprises du profil : 129 g × 4 / 1850 kcal = 28 %.
    expect(screen.getByTestId('manual-pct-protein_g')).toHaveTextContent('28');
    expect(screen.getByText(/Calculé : 129 g/)).toBeInTheDocument();

    const set = async (id: string, v: string) => {
      await user.clear(screen.getByTestId(id));
      await user.type(screen.getByTestId(id), v);
    };
    await set('manual-kcal', '2000');
    await set('manual-protein_g', '150');
    await set('manual-carbs_g', '200');
    await set('manual-fat_g', '60');
    expect(screen.getByTestId('manual-pct-protein_g')).toHaveTextContent('30');
    expect(screen.getByTestId('manual-pct-carbs_g')).toHaveTextContent('40');
    expect(screen.getByTestId('manual-pct-fat_g')).toHaveTextContent('27');
    expect(screen.getByTestId('manual-split')).toHaveTextContent(`Les macros font ${formatNumber(1940, 0)}`);
    expect(screen.getByTestId('manual-diff')).toHaveTextContent('60 kcal de moins');

    await user.click(screen.getByTestId('profile-save'));
    await waitFor(() => expect(window.location.pathname).toBe('/profil'));
    expect(putBody).toMatchObject({
      targets_mode: 'manual',
      targets: { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60, fiber_g: 26, water_ml: 2250 },
    });
  });
});
