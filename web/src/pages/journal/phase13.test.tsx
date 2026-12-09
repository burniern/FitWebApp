/**
 * Phase 13 — Nutrition, Aujourd'hui, Progrès : unités impériales + kJ, mode « grand confort »,
 * prises supplémentaires (`custom_<n>`) dans le journal, l'ajout d'aliments et le tableau de bord.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dashboard, DiaryDay, DiaryEntry, DiaryEntryInput, Food, Macros, UserPreferences } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { todayISO } from '../../lib/format';
import { isMealKey, journalMeals } from '../../lib/meals';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';
import { meFixture, preferencesFixture } from '../../test/accountFixtures';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

afterEach(() => {
  vi.unstubAllGlobals();
});

const DATE = '2026-11-28';
const ZERO: Macros = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };
const P100: Macros = { kcal: 52, protein_g: 0.3, carbs_g: 11.4, fat_g: 0.2, fiber_g: 2.4, sugars_g: 10.3, sat_fat_g: null, salt_g: 0 };

const APPLE: Food = {
  id: 10,
  dish: false,
  serving_source: null,
  source: 'swiss',
  source_id: 'ch-1',
  barcode: null,
  name: 'Pomme, crue',
  brand: null,
  category: 'Fruits',
  serving_g: 150,
  serving_label: '1 pomme moyenne',
  micros: {},
  favorite: false,
  ...P100,
};

const GOUTER: UserPreferences['meals'][number] = { key: 'custom_1', label: 'Goûter', enabled: true, share: 0.05 };

function entry(over: Partial<DiaryEntry> = {}): DiaryEntry {
  return {
    id: 1,
    date: DATE,
    meal: 'breakfast',
    food_id: 10,
    name: 'Pomme, crue',
    quantity_g: 200,
    micros: {},
    per100: P100,
    origin: 'search',
    created_at: '2026-11-28T07:00:00Z',
    ...P100,
    kcal: 104,
    ...over,
  };
}

function day(entries: DiaryEntry[], date = DATE): DiaryDay {
  const byMeal: DiaryDay['byMeal'] = { breakfast: { ...ZERO }, lunch: { ...ZERO }, dinner: { ...ZERO }, snack: { ...ZERO } };
  const totals = byMeal as Record<string, Macros>;
  for (const e of entries) {
    const m = totals[e.meal] ?? { ...ZERO };
    totals[e.meal] = { ...m, kcal: m.kcal + e.kcal };
  }
  const kcal = entries.reduce((a, e) => a + e.kcal, 0);
  return {
    date,
    entries,
    water: [{ id: 5, date, ml: 500, created_at: '2026-11-28T08:00:00Z' }],
    totals: { ...ZERO, kcal, micros: {}, water_ml: 500 },
    byMeal,
    targets: { kcal: 2000, protein_g: 130, carbs_g: 220, fat_g: 60, fiber_g: 28, water_ml: 2500 },
  };
}

function routes(prefs: UserPreferences, extra: Record<string, Handler> = {}) {
  return mockApi({
    'GET /api/auth/me': () => ({ status: 200, body: meFixture({ preferences: prefs }) }),
    'GET /api/foods/recent': () => ({ status: 200, body: [APPLE] }),
    'GET /api/foods/favorites': () => ({ status: 200, body: [] }),
    ...extra,
  });
}

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

describe('lib/meals — prises supplémentaires', () => {
  const prefs = preferencesFixture({ meals: [...preferencesFixture().meals, GOUTER, { key: 'custom_2', label: null, enabled: false, share: 0 }] });

  it('isMealKey : repas standard ou prise des préférences', () => {
    expect(isMealKey('lunch', prefs)).toBe(true);
    expect(isMealKey('custom_1', prefs)).toBe(true);
    expect(isMealKey('custom_2', prefs)).toBe(true);
    expect(isMealKey('custom_9', prefs)).toBe(false);
    expect(isMealKey('brunch', prefs)).toBe(false);
    expect(isMealKey(undefined, prefs)).toBe(false);
  });

  it('journalMeals : repas activés, puis ceux qui ont des entrées (même désactivés ou supprimés)', () => {
    expect(journalMeals(prefs).map((m) => m.key)).toEqual(['breakfast', 'lunch', 'dinner', 'snack', 'custom_1']);
    expect(journalMeals(prefs).find((m) => m.key === 'custom_1')?.label).toBe('Goûter');
    expect(journalMeals(prefs, ['custom_2', 'custom_7']).map((m) => m.key)).toEqual([
      'breakfast',
      'lunch',
      'dinner',
      'snack',
      'custom_1',
      'custom_2',
      'custom_7',
    ]);
  });
});

describe('Journal — prises supplémentaires', () => {
  it('affiche la prise « Goûter » avec son total et y ajoute un aliment', async () => {
    let posted: DiaryEntryInput | null = null;
    const prefs = preferencesFixture({ meals: [...preferencesFixture().meals, GOUTER] });
    routes(prefs, {
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([entry(), entry({ id: 2, meal: 'custom_1', kcal: 180 })]) }),
      'POST /api/diary/entries': (init) => {
        posted = bodyOf<DiaryEntryInput>(init);
        return { status: 201, body: entry({ meal: 'custom_1' }) };
      },
    });
    const user = userEvent.setup();
    renderAt(`/journal?date=${DATE}`);

    const section = await screen.findByTestId('journal-meal-custom_1');
    expect(within(section).getByText('Goûter')).toBeInTheDocument();
    expect(screen.getByTestId('journal-meal-total-custom_1')).toHaveTextContent('180');
    expect(screen.getByTestId('journal-meal-total-breakfast')).toHaveTextContent('104');

    await user.click(screen.getByTestId('journal-add-custom_1'));
    expect(window.location.search).toContain('repas=custom_1');
    expect(await screen.findByRole('heading', { level: 1 })).toHaveTextContent('Goûter');
    await user.click((await screen.findAllByTestId('food-result'))[0]!);
    await user.click(await screen.findByTestId('qty-submit'));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toMatchObject({ date: DATE, meal: 'custom_1', food_id: 10, quantity_g: 150 });
  });

  it('une clé de repas inconnue dans l’URL retombe sur un repas standard', async () => {
    routes(preferencesFixture(), { [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }) });
    renderAt(`/journal/ajouter?date=${DATE}&repas=custom_9`);
    const h1 = await screen.findByRole('heading', { level: 1 });
    expect(h1).not.toHaveTextContent(/custom|Prise/);
  });
});

describe('Journal en impérial + kJ', () => {
  it('énergie en kJ, eau en fl oz, quantité saisie en oz et envoyée en grammes', async () => {
    let posted: DiaryEntryInput | null = null;
    routes(preferencesFixture({ unit_system: 'imperial', energy_unit: 'kj' }), {
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([entry()]) }),
      'POST /api/diary/entries': (init) => {
        posted = bodyOf<DiaryEntryInput>(init);
        return { status: 201, body: entry() };
      },
    });
    const user = userEvent.setup();
    renderAt(`/journal?date=${DATE}`);

    // 104 kcal = 435 kJ ; objectif 2000 kcal = 8368 kJ.
    expect(await screen.findByTestId('journal-day-kcal')).toHaveTextContent(/435.*8.368 kJ/);
    expect(screen.getByTestId('journal-meal-total-breakfast')).toHaveTextContent(/435\skJ/);
    expect(screen.getByTestId('journal-water-add-250')).toHaveTextContent(/fl oz/);
    expect(screen.getByTestId('journal-water-total')).toHaveTextContent(/fl oz/);

    await user.click(screen.getByTestId('journal-add-lunch'));
    await user.click((await screen.findAllByTestId('food-result'))[0]!);
    const qty = await screen.findByTestId('qty-input');
    expect(qty).toHaveValue('5,3'); // 150 g ≈ 5,3 oz
    expect(screen.getByRole('button', { name: /^8\soz$/ })).toBeInTheDocument();
    await user.clear(qty);
    await user.type(qty, '8');
    await user.click(screen.getByTestId('qty-submit'));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.meal).toBe('lunch');
    expect(posted!.quantity_g).toBeCloseTo(226.8, 1);
  });
});

describe('Mode « grand confort »', () => {
  const comfort = preferencesFixture({ comfort: true });

  it('journal : macros et liste de l’eau derrière « Plus d’options »', async () => {
    routes(comfort, { [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([entry()]) }) });
    const user = userEvent.setup();
    renderAt(`/journal?date=${DATE}`);
    const toggle = await screen.findByTestId('journal-macros-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('Plus d’options');
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(toggle).toHaveTextContent('Moins d’options');
  });

  it('ajout : 3 onglets principaux, les autres modes derrière « Plus »', async () => {
    routes(comfort, { [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }) });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=dinner`);
    expect(await screen.findByTestId('add-tab-search')).toBeInTheDocument();
    expect(screen.getByTestId('add-tab-scan')).toBeInTheDocument();
    expect(screen.getByTestId('add-tab-manual')).toBeInTheDocument();
    expect(screen.queryByTestId('add-tab-favorites')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('add-tab-more'));
    await user.click(await screen.findByTestId('add-more-favorites'));
    expect(screen.getByTestId('add-tab-more')).toHaveAttribute('aria-selected', 'true');
  });

  it('Aujourd’hui : énergie, eau et poids d’abord, repas et séance derrière « Plus d’options »', async () => {
    const dashboard: Dashboard = {
      date: todayISO(),
      targets: { kcal: 2000, protein_g: 150, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2500 },
      totals: { ...ZERO, kcal: 500, micros: {}, water_ml: 500 },
      by_meal: { breakfast: { ...ZERO, kcal: 500 }, lunch: ZERO, dinner: ZERO, snack: ZERO },
      latest_weight: { id: 1, date: todayISO(), weight_kg: 80, note: null },
      weight_trend_7d_kg: null,
      active_workout: null,
      next_program_day: null,
      workouts_this_week: 0,
      training_day: false,
      cardio: { sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 },
      day_plan: { date: '2026-12-01', type: 'rest', source: 'none', detected: 'rest', cycling: false, targets: null },
    };
    routes(comfort, { 'GET /api/dashboard': () => ({ status: 200, body: dashboard }) });
    const user = userEvent.setup();
    renderAt('/');
    expect(await screen.findByTestId('today-weight')).toBeInTheDocument();
    expect(screen.queryByTestId('dash-meals')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('today-more-toggle'));
    expect(await screen.findByTestId('dash-meals')).toBeInTheDocument();
  });
});

describe('Aujourd’hui — énergie par repas', () => {
  it('liste les repas activés et la prise supplémentaire, avec un raccourci d’ajout', async () => {
    const prefs = preferencesFixture({ meals: [...preferencesFixture().meals, GOUTER] });
    const dashboard: Dashboard = {
      date: todayISO(),
      targets: null,
      totals: { ...ZERO, kcal: 650, micros: {}, water_ml: 0 },
      by_meal: { breakfast: { ...ZERO, kcal: 450 }, lunch: ZERO, dinner: ZERO, snack: ZERO, custom_1: { ...ZERO, kcal: 200 } },
      latest_weight: null,
      weight_trend_7d_kg: null,
      active_workout: null,
      next_program_day: null,
      workouts_this_week: 0,
      training_day: false,
      cardio: { sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 },
      day_plan: { date: '2026-12-01', type: 'rest', source: 'none', detected: 'rest', cycling: false, targets: null },
    };
    routes(prefs, { 'GET /api/dashboard': () => ({ status: 200, body: dashboard }) });
    renderAt('/');
    const card = await screen.findByTestId('dash-meals');
    expect(within(card).getByText('Goûter')).toBeInTheDocument();
    expect(screen.getByTestId('dash-meal-total-breakfast')).toHaveTextContent('450');
    expect(screen.getByTestId('dash-meal-total-custom_1')).toHaveTextContent('200');
    expect(screen.getByTestId('dash-meal-total-lunch')).toHaveTextContent('0');
    expect(screen.getByTestId('dash-meal-add-custom_1')).toHaveAttribute('href', `/journal/ajouter?date=${todayISO()}&repas=custom_1`);
    expect(screen.getByTestId('dash-meal-add-custom_1')).toHaveAccessibleName('Ajouter un aliment : Goûter');
  });
});

describe('Progrès en impérial', () => {
  it('poids et historique affichés en lb', async () => {
    routes(preferencesFixture({ unit_system: 'imperial' }), {
      'GET /api/weights': () => ({
        status: 200,
        body: [
          { id: 1, date: '2026-11-20', weight_kg: 80, note: null },
          { id: 2, date: '2026-11-27', weight_kg: 79.5, note: null },
        ],
      }),
    });
    renderAt('/progres');
    // 79,5 kg = 175,3 lb
    expect(await screen.findByTestId('weight-latest')).toHaveTextContent('175,3');
    expect(screen.getByTestId('weight-list')).toHaveTextContent(/lb/);
    expect(screen.getByTestId('weight-list')).not.toHaveTextContent(/kg/);
  });
});
