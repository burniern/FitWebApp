import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dashboard, DiarySummaryDay, Food, Profile, Recipe, RecipeInput, WaterEntry } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { addDaysISO, formatNumber, todayISO } from '../../lib/format';
import { bodyOf, json, mockApi, type Handler } from '../../test/mockApi';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  const { cloneElement } = await import('react');
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) =>
      cloneElement(children, { width: 360, height: 220 }),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const ME: Handler = () => ({ status: 200, body: { authenticated: true, onboarded: true } });
const TARGETS = { kcal: 2210, protein_g: 150, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2500 };
const n0 = (v: number) => formatNumber(v, 0);

function dashboard(over: Partial<Dashboard> = {}, totals: Partial<Dashboard['totals']> = {}): Dashboard {
  return {
    date: todayISO(),
    targets: TARGETS,
    totals: {
      kcal: 1500,
      protein_g: 90,
      carbs_g: 160,
      fat_g: 50,
      fiber_g: 18,
      sugars_g: null,
      sat_fat_g: null,
      salt_g: null,
      micros: {},
      water_ml: 750,
      ...totals,
    },
    by_meal: { breakfast: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, lunch: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, dinner: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, snack: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null } },
    latest_weight: { id: 1, date: todayISO(), weight_kg: 78.2, note: null },
    weight_trend_7d_kg: -0.4,
    active_workout: null,
    next_program_day: null,
    workouts_this_week: 2,
    training_day: false,
    cardio: { sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 },
    day_plan: { date: '2026-12-01', type: 'rest', source: 'none', detected: 'rest', cycling: false, targets: null },
    ...over,
  };
}

describe('Tableau de bord', () => {
  it('affiche les kcal restantes, les macros et la séance', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({
        status: 200,
        body: dashboard({ next_program_day: { program_id: 1, program_name: 'PPL', day_index: 0, day_name: 'Push' } }),
      }),
    });
    renderAt('/');
    expect(await screen.findByTestId('dash-kcal-remaining')).toHaveTextContent(n0(710));
    expect(screen.getByText('kcal restantes')).toBeInTheDocument();
    expect(screen.getByText(`sur ${n0(2210)}`)).toBeInTheDocument();
    expect(screen.getByTestId('dash-kcal-consumed')).toHaveTextContent(n0(1500));
    expect(screen.getByTestId('dash-macro-protein')).toHaveTextContent('90 / 150');
    expect(screen.getByTestId('dash-macro-carbs')).toHaveTextContent('160 / 250');
    expect(screen.getByTestId('dash-macro-fat')).toHaveTextContent('50 / 70');
    expect(screen.getByTestId('water-total')).toHaveTextContent('750');
    expect(screen.getByText('Prochaine séance : Push')).toBeInTheDocument();
    expect(screen.getByTestId('dash-workouts-week')).toHaveTextContent('2 séances cette semaine');
    expect(screen.getByTestId('today-weight')).toHaveTextContent(formatNumber(78.2, 1));
    const href = screen.getByTestId('dash-add-meal').getAttribute('href') ?? '';
    expect(href).toMatch(new RegExp(`^/journal/ajouter\\?date=${todayISO()}&repas=(breakfast|lunch|snack|dinner)$`));
    expect(fetchMock).toHaveBeenCalledWith(`/api/dashboard?date=${todayISO()}`, expect.anything());
  });

  it('signale un dépassement en rouge et « Reprendre la séance »', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({
        status: 200,
        body: dashboard(
          {
            active_workout: {
              id: 'w1',
              name: 'Haut du corps',
              status: 'active',
              started_at: new Date().toISOString(),
              ended_at: null,
              duration_s: null,
              exercise_count: 2,
              set_count: 3,
              volume_kg: 1000,
              new_records: 0,
            },
          },
          { kcal: 2330 },
        ),
      }),
    });
    renderAt('/');
    const remaining = await screen.findByTestId('dash-kcal-remaining');
    expect(remaining).toHaveTextContent('+120');
    expect(remaining).toHaveClass('text-danger');
    expect(screen.getByText('kcal de trop')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Reprendre la séance/ })).toHaveAttribute('href', '/entrainement/seance');
  });

  it('invite à configurer le profil sans objectifs', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({ status: 200, body: dashboard({ targets: null }) }),
    });
    renderAt('/');
    expect(await screen.findByTestId('dash-setup-profile')).toHaveAttribute('href', '/bienvenue');
    expect(screen.queryByTestId('dash-kcal-remaining')).not.toBeInTheDocument();
    expect(screen.getByText('Démarrer une séance')).toBeInTheDocument();
  });

  it('ajoute de l’eau de façon optimiste, puis annule via le toast', async () => {
    let water = 750;
    let release: (() => void) | null = null;
    const posted: unknown[] = [];
    const deleted: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/auth/me') return json(200, { authenticated: true, onboarded: true });
      if (url.startsWith('/api/dashboard')) return json(200, dashboard({}, { water_ml: water }));
      if (method === 'POST' && url === '/api/diary/water') {
        posted.push(bodyOf(init));
        await new Promise<void>((r) => (release = r));
        water += 250;
        const entry: WaterEntry = { id: 42, date: todayISO(), ml: 250, created_at: new Date().toISOString() };
        return json(201, entry);
      }
      if (method === 'DELETE' && url === '/api/diary/water/42') {
        deleted.push(url);
        water -= 250;
        return json(204);
      }
      return json(404, { error: { code: 'NOT_FOUND', message: 'Introuvable.' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const user = userEvent.setup();
    renderAt('/');
    expect(await screen.findByTestId('water-total')).toHaveTextContent('750');

    await user.click(screen.getByTestId('water-add-250'));
    // Mise à jour immédiate, avant la réponse du serveur.
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent(n0(1000)));
    expect(posted).toEqual([{ date: todayISO(), ml: 250 }]);
    release!();

    const toast = await screen.findByText('250 ml d’eau ajoutés.');
    await user.click(within(toast.parentElement!).getByRole('button', { name: 'Annuler' }));
    await waitFor(() => expect(deleted).toEqual(['/api/diary/water/42']));
    await waitFor(() => expect(screen.getByTestId('water-total')).toHaveTextContent('750'));
  });

  it('annule l’ajout d’eau si le serveur refuse', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({ status: 200, body: dashboard() }),
      'POST /api/diary/water': () => ({ status: 400, body: { error: { code: 'VALIDATION', message: 'Quantité invalide.' } } }),
    });
    const user = userEvent.setup();
    renderAt('/');
    await screen.findByTestId('water-total');
    await user.click(screen.getByTestId('water-add-500'));
    expect(await screen.findByText('Eau non enregistrée : Quantité invalide.')).toBeInTheDocument();
    expect(screen.getByTestId('water-total')).toHaveTextContent('750');
  });
});

const macros = (kcal: number, p: number, c: number, f: number) => ({
  kcal,
  protein_g: p,
  carbs_g: c,
  fat_g: f,
  fiber_g: null,
  sugars_g: null,
  sat_fat_g: null,
  salt_g: null,
});

function food(id: number, name: string, m: ReturnType<typeof macros>): Food {
  return {
    id,
    dish: false,
    serving_source: null,
    source: 'swiss',
    source_id: null,
    barcode: null,
    name,
    brand: null,
    category: null,
    serving_g: null,
    serving_label: null,
    micros: {},
    favorite: false,
    ...m,
  };
}

describe('Recettes', () => {
  it('compose une recette : recherche, quantités, valeurs par portion, enregistrement', async () => {
    let created: RecipeInput | null = null;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/recipes': () => ({ status: 200, body: [] }),
      'GET /api/foods/search': (_init, url) => {
        const q = new URL(url, 'http://x').searchParams.get('q') ?? '';
        const items = q.startsWith('pât')
          ? [food(1, 'Pâtes crues', macros(350, 12, 70, 2))]
          : q.startsWith('pou')
            ? [food(2, 'Poulet', macros(100, 20, 0, 2))]
            : [];
        return { status: 200, body: { items, offline: false } };
      },
      'POST /api/recipes': (init) => {
        created = bodyOf<RecipeInput>(init);
        return { status: 201, body: { id: 5, ...created } };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/recettes');
    await user.click(await screen.findByTestId('recipe-new'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Nouvelle recette' })).toBeInTheDocument();

    await user.click(screen.getByTestId('recipe-save'));
    expect(screen.getByText('Indiquez un nom.')).toBeInTheDocument();
    expect(screen.getByText('Ajoutez au moins un ingrédient.')).toBeInTheDocument();

    await user.type(screen.getByTestId('recipe-name'), 'Pâtes au poulet');
    const servings = screen.getByTestId('recipe-servings');
    await user.clear(servings);
    await user.type(servings, '4');

    await user.type(screen.getByTestId('recipe-ingredient-search'), 'pâtes');
    await user.click(await screen.findByTestId('recipe-ingredient-result'));
    await user.type(screen.getByTestId('recipe-ingredient-search'), 'poulet');
    await waitFor(() => expect(screen.getByTestId('recipe-ingredient-result')).toHaveTextContent('Poulet'));
    await user.click(screen.getByTestId('recipe-ingredient-result'));

    const qty = screen.getAllByTestId('recipe-ingredient-qty');
    expect(qty).toHaveLength(2);
    await user.clear(qty[0]!);
    await user.type(qty[0]!, '200');
    await user.clear(qty[1]!);
    await user.type(qty[1]!, '300');

    // 700 + 300 kcal pour 500 g, 4 portions.
    expect(screen.getByTestId('recipe-total-g')).toHaveTextContent('500 g');
    expect(screen.getByTestId('recipe-serving-kcal')).toHaveTextContent('250 kcal');
    expect(screen.getByTestId('recipe-serving-protein_g')).toHaveTextContent('21 g');
    expect(screen.getByTestId('recipe-per100-kcal')).toHaveTextContent('200 kcal');

    await user.click(screen.getByTestId('recipe-save'));
    await waitFor(() => expect(window.location.pathname).toBe('/profil/recettes'));
    expect(created).toEqual({
      name: 'Pâtes au poulet',
      servings: 4,
      notes: null,
      items: [
        { food_id: 1, name: 'Pâtes crues', quantity_g: 200, per100: macros(350, 12, 70, 2) },
        { food_id: 2, name: 'Poulet', quantity_g: 300, per100: macros(100, 20, 0, 2) },
      ],
    });
  });

  it('liste les recettes et ouvre l’éditeur existant', async () => {
    const recipe: Recipe = {
      id: 3,
      name: 'Porridge',
      servings: 2,
      notes: null,
      items: [{ food_id: 9, name: 'Flocons', quantity_g: 100, per100: macros(370, 13, 60, 7) }],
      total_g: 100,
      per_serving: { ...macros(185, 6.5, 30, 3.5), quantity_g: 50 },
      per100: macros(370, 13, 60, 7),
      food_id: 99,
      created_at: '2026-11-01T08:00:00Z',
      updated_at: '2026-11-01T08:00:00Z',
    };
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/recipes': () => ({ status: 200, body: [recipe] }),
      'GET /api/recipes/3': () => ({ status: 200, body: recipe }),
    });
    const user = userEvent.setup();
    renderAt('/profil/recettes');
    const item = await screen.findByTestId('recipe-item');
    expect(item).toHaveTextContent('Porridge');
    expect(item).toHaveTextContent('185 kcal');
    await user.click(item);
    expect(await screen.findByTestId('recipe-name')).toHaveValue('Porridge');
    expect(screen.getByTestId('recipe-serving-kcal')).toHaveTextContent('185 kcal');
  });
});

describe('Progrès › Nutrition', () => {
  it('affiche les moyennes et les jours dans l’objectif', async () => {
    const today = todayISO();
    const summary: DiarySummaryDay[] = [
      { date: addDaysISO(today, -2), kcal: 2000, protein_g: 100, carbs_g: 200, fat_g: 60, water_ml: 1500 },
      { date: addDaysISO(today, -1), kcal: 2600, protein_g: 130, carbs_g: 300, fat_g: 90, water_ml: 0 },
      { date: today, kcal: 1600, protein_g: 70, carbs_g: 160, fat_g: 45, water_ml: 2500 },
    ];
    const urls: string[] = [];
    const profile = { targets: { ...TARGETS, kcal: 2000 } } as Profile;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/profile': () => ({ status: 200, body: { profile } }),
      'GET /api/weights': () => ({ status: 200, body: [] }),
      'GET /api/diary/summary': (_init, url) => {
        urls.push(url);
        return { status: 200, body: summary };
      },
    });
    const user = userEvent.setup();
    renderAt('/progres');
    await user.click(await screen.findByTestId('progress-tab-nutrition'));
    expect(await screen.findByTestId('nutrition-avg-kcal')).toHaveTextContent(`${n0(2066.67)} kcal`);
    expect(screen.getByTestId('nutrition-avg-protein')).toHaveTextContent('100 g');
    expect(screen.getByTestId('nutrition-avg-carbs')).toHaveTextContent('220 g');
    expect(screen.getByTestId('nutrition-avg-fat')).toHaveTextContent('65 g');
    expect(screen.getByTestId('nutrition-avg-water')).toHaveTextContent(`${n0(2000)} ml`);
    expect(screen.getByTestId('nutrition-logged-days')).toHaveTextContent('3');
    expect(screen.getByTestId('nutrition-on-target')).toHaveTextContent('1');
    expect(urls[0]).toBe(`/api/diary/summary?from=${addDaysISO(today, -6)}&to=${today}`);

    await user.click(screen.getByTestId('nutrition-range-30'));
    await waitFor(() => expect(urls).toContain(`/api/diary/summary?from=${addDaysISO(today, -29)}&to=${today}`));
  });
});
