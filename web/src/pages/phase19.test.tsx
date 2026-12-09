/**
 * Phase 19 « Nutrition + » : copie de repas / journée et raccourcis, bilan hebdomadaire, jeûne intermittent
 * (stockage local, synchronisation), filtre « Restaurant / plats », mémoire des corrections photo.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  DiaryCopyRequest,
  DiaryDay,
  DiaryEntry,
  DiaryShortcuts,
  Fast,
  FastingState,
  FastStartRequest,
  Food,
  Macros,
  PhotoAnalysis,
  PhotoLearnItem,
  WeeklyReview,
} from '@shared/types';
import { App, createQueryClient } from '../App';
import { addDaysISO, todayISO } from '../lib/format';
import {
  FAST_STORAGE_KEY,
  fromLocalInput,
  loadLocalFast,
  presetMinutes,
  saveLocalFast,
  syncLocalFast,
  toLocalInput,
  type LocalFast,
} from '../lib/fasting';
import { ApiErrorClass } from '../api/client';
import { bodyOf, mockApi, type Handler } from '../test/mockApi';
import { aiFeaturesFixture, meFixture, preferencesFixture } from '../test/accountFixtures';
import { insightParams } from './progress/ReviewTab';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('../lib/image', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../lib/image')>();
  return { ...mod, compressImage: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })) };
});

const TODAY = todayISO();
const YESTERDAY = addDaysISO(TODAY, -1);
const P100: Macros = { kcal: 100, protein_g: 5, carbs_g: 10, fat_g: 3, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };

function entry(over: Partial<DiaryEntry>): DiaryEntry {
  return {
    id: 1,
    date: TODAY,
    meal: 'lunch',
    food_id: null,
    name: 'Salade',
    quantity_g: 100,
    micros: {},
    per100: P100,
    origin: 'manual',
    created_at: `${TODAY}T11:00:00Z`,
    ...P100,
    ...over,
  };
}

function day(entries: DiaryEntry[], date = TODAY): DiaryDay {
  const z = { ...P100, kcal: 0 };
  return {
    date,
    entries,
    water: [],
    totals: { ...P100, kcal: entries.reduce((a, e) => a + e.kcal, 0), micros: {}, water_ml: 0 },
    byMeal: { breakfast: z, lunch: z, dinner: z, snack: z },
    targets: null,
  } as DiaryDay;
}

const me = (fasting = false): Handler => () => ({
  status: 200,
  body: meFixture({ preferences: preferencesFixture({ fasting }), ai_features: aiFeaturesFixture() }),
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

// ───────────── Copie et raccourcis ─────────────

describe('Journal : copie et « Comme hier »', () => {
  it('repas vide : « Comme hier » propose le repas d’hier, confirmation puis copie serveur', async () => {
    let copied: DiaryCopyRequest | null = null;
    const shortcuts: DiaryShortcuts = {
      date: TODAY,
      meals: {
        breakfast: {
          previous: { date: YESTERDAY, meal: 'breakfast', count: 2, kcal: 420, names: ['Muesli', 'Yogourt nature'] },
          usual: null,
        },
      },
    };
    mockApi({
      'GET /api/auth/me': me(),
      [`GET /api/diary/${TODAY}`]: () => ({ status: 200, body: day([entry({})]) }),
      [`GET /api/diary/${TODAY}/shortcuts`]: () => ({ status: 200, body: shortcuts }),
      'POST /api/diary/copy': (init) => {
        copied = bodyOf(init);
        return { status: 201, body: { created: [entry({ id: 7, meal: 'breakfast' }), entry({ id: 8, meal: 'breakfast' })], skipped: 0 } };
      },
    });
    const user = userEvent.setup();
    renderAt('/journal');
    const btn = await screen.findByTestId('journal-shortcut-previous-breakfast');
    expect(btn).toHaveTextContent('Comme hier');
    expect(screen.queryByTestId('journal-shortcuts-lunch')).toBeNull(); // repas déjà rempli
    await user.click(btn);
    const sheet = await screen.findByTestId('shortcut-sheet');
    expect(sheet).toHaveTextContent('2 aliments');
    expect(sheet).toHaveTextContent('Muesli et Yogourt nature');
    await user.click(within(sheet).getByTestId('shortcut-confirm'));
    await waitFor(() => expect(copied).toEqual({ from_date: YESTERDAY, from_meal: 'breakfast', to_date: TODAY, to_meal: 'breakfast' }));
    expect(await screen.findByText('2 aliments ajoutés (Petit-déjeuner).')).toBeInTheDocument();
  });

  it('menu d’un repas : « Copier vers… » passe par la copie serveur, date limitée à J+7', async () => {
    let copied: DiaryCopyRequest | null = null;
    mockApi({
      'GET /api/auth/me': me(),
      [`GET /api/diary/${TODAY}`]: () => ({ status: 200, body: day([entry({})]) }),
      [`GET /api/diary/${TODAY}/shortcuts`]: () => ({ status: 200, body: { date: TODAY, meals: {} } }),
      'POST /api/diary/copy': (init) => {
        copied = bodyOf(init);
        return { status: 200, body: { created: [], skipped: 1 } };
      },
    });
    const user = userEvent.setup();
    renderAt('/journal');
    await user.click(await screen.findByTestId('journal-menu-lunch'));
    await user.click(await screen.findByTestId('meal-copy'));
    expect(screen.getByTestId('meal-copy-date')).toHaveAttribute('max', addDaysISO(TODAY, 7));
    await user.click(screen.getByTestId('meal-copy-submit'));
    await waitFor(() => expect(copied).toEqual({ from_date: TODAY, from_meal: 'lunch', to_date: addDaysISO(TODAY, 1), to_meal: 'lunch' }));
    expect(await screen.findByText('Déjà copié : rien n’a été dupliqué.')).toBeInTheDocument();
  });

  it('« Copier la journée vers… » : sans repas de destination', async () => {
    let copied: DiaryCopyRequest | null = null;
    mockApi({
      'GET /api/auth/me': me(),
      [`GET /api/diary/${TODAY}`]: () => ({ status: 200, body: day([entry({}), entry({ id: 2, meal: 'dinner' })]) }),
      [`GET /api/diary/${TODAY}/shortcuts`]: () => ({ status: 200, body: { date: TODAY, meals: {} } }),
      'POST /api/diary/copy': (init) => {
        copied = bodyOf(init);
        return { status: 201, body: { created: [entry({ id: 9 }), entry({ id: 10 })], skipped: 0 } };
      },
    });
    const user = userEvent.setup();
    renderAt('/journal');
    await user.click(await screen.findByTestId('journal-copy-day'));
    expect(screen.getByTestId('day-copy-submit')).toHaveTextContent('Copier 2 aliments');
    await user.click(screen.getByTestId('day-copy-submit'));
    await waitFor(() => expect(copied).toEqual({ from_date: TODAY, to_date: addDaysISO(TODAY, 1) }));
  });
});

// ───────────── Bilan hebdomadaire ─────────────

function review(over: Partial<WeeklyReview> = {}): WeeklyReview {
  const start = '2026-11-23';
  return {
    week_start: start,
    week_end: '2026-11-29',
    today: TODAY,
    current: false,
    days_elapsed: 7,
    days: Array.from({ length: 7 }, (_, i) => ({
      date: addDaysISO(start, i),
      logged: i < 5,
      kcal: i < 5 ? 1900 : 0,
      protein_g: 80,
      carbs_g: 200,
      fat_g: 60,
      water_ml: 1500,
      day_type: 'rest',
      targets: { kcal: 2000, protein_g: 100, carbs_g: 230, fat_g: 65, fiber_g: 30, water_ml: 2000 },
      in_target: i < 5 ? true : null,
      future: false,
    })),
    logged_days: 5,
    in_target_days: 5,
    averages: { kcal: 1900, protein_g: 80, carbs_g: 200, fat_g: 60 },
    target_averages: { kcal: 2000, protein_g: 100, carbs_g: 230, fat_g: 65 },
    water: { avg_ml: 1500, days_reached: 0, target_ml: 2000 },
    weight: { avg_kg: 62.4, first_kg: 62.6, last_kg: 62.2, entries: 3, previous_avg_kg: 63, change_kg: -0.6 },
    activities: [{ kind: 'strength', sessions: 2, minutes: 110 }],
    insights: [
      { key: 'logging_good', tone: 'positive', params: { days: 5, total: 7 } },
      { key: 'target_days', tone: 'positive', params: { days: 5, total: 5 } },
      { key: 'water_low', tone: 'tip', params: { ml: 1500, target: 2000 } },
    ],
    has_next: true,
    ...over,
  };
}

describe('Progrès › Bilan', () => {
  it('affiche les constats et la régularité, navigue d’une semaine à l’autre', async () => {
    const urls: string[] = [];
    mockApi({
      'GET /api/auth/me': me(),
      'GET /api/review/week': (_i, url) => {
        urls.push(url);
        return { status: 200, body: url.includes('start=2026-11-16') ? review({ week_start: '2026-11-16', week_end: '2026-11-22' }) : review() };
      },
    });
    const user = userEvent.setup();
    renderAt('/progres?onglet=bilan');
    expect(await screen.findByTestId('review-insight-logging_good')).toHaveTextContent('Journal tenu 5 jours sur 7');
    expect(screen.getByTestId('review-insight-water_low')).toHaveTextContent(/1.500 ml/);
    expect(screen.getByTestId('review-logged')).toHaveTextContent('5 / 7 jours notés');
    expect(screen.getByTestId('review-in-target')).toHaveTextContent('5 jours dans la cible sur 5');
    expect(screen.getByTestId('review-weight')).toHaveTextContent('62,4');
    await user.click(screen.getByTestId('review-prev'));
    await waitFor(() => expect(urls.at(-1)).toContain('start=2026-11-16'));
  });

  it('paramètres des constats formatés dans les unités de l’utilisateur', () => {
    expect(insightParams({ key: 'energy_above', tone: 'tip', params: { kcal: 250 } }).kcal).toMatch(/250/);
    expect(insightParams({ key: 'weight_change', tone: 'neutral', params: { kg: -0.6 } }).kg).toMatch(/0,6/);
  });
});

// ───────────── Jeûne intermittent ─────────────

describe('Jeûne : logique locale', () => {
  it('préréglages et durée personnalisée bornée', () => {
    expect(presetMinutes('16:8', null)).toBe(960);
    expect(presetMinutes('custom', 20)).toBe(1200);
    expect(presetMinutes('custom', 0.5)).toBeNull();
    expect(presetMinutes('custom', 80)).toBeNull();
  });

  it('stockage local tolérant et champs date-heure locaux', () => {
    localStorage.setItem(FAST_STORAGE_KEY, '{pas du json');
    expect(loadLocalFast()).toBeNull();
    const f: LocalFast = { client_id: 'c1', id: null, started_at: '2026-12-01T18:00:00.000Z', target_minutes: 960, preset: '16:8', notify: false, ended_at: null };
    saveLocalFast(f);
    expect(loadLocalFast()).toEqual(f);
    saveLocalFast(null);
    expect(loadLocalFast()).toBeNull();
    expect(fromLocalInput(toLocalInput(f.started_at))).toBe(f.started_at);
    expect(fromLocalInput('n’importe quoi')).toBeNull();
  });

  it('synchronisation : démarrage idempotent puis fin ; fin déjà enregistrée ailleurs ignorée', async () => {
    const started: FastStartRequest[] = [];
    const fast = (id: number): Fast => ({ id, client_id: 'c1', started_at: 'x', ended_at: null, target_minutes: 960, preset: '16:8', notify: false, completed: false });
    const local: LocalFast = { client_id: 'c1', id: null, started_at: '2026-12-01T18:00:00.000Z', target_minutes: 960, preset: '16:8', notify: true, ended_at: null };
    const apiFns = {
      start: async (r: FastStartRequest) => {
        started.push(r);
        return fast(42);
      },
      end: async () => {
        throw new ApiErrorClass('CONFLICT', 'Ce jeûne est déjà terminé.', 409);
      },
    };
    expect(await syncLocalFast(local, apiFns)).toMatchObject({ id: 42 });
    expect(started[0]).toMatchObject({ client_id: 'c1', started_at: local.started_at, notify: true });
    expect(await syncLocalFast({ ...local, id: 42, ended_at: '2026-12-02T10:00:00.000Z' }, apiFns)).toBeNull();
    // Hors ligne : l'erreur remonte, l'état local est conservé par l'appelant.
    await expect(syncLocalFast(local, { ...apiFns, start: async () => Promise.reject(new TypeError('Failed to fetch')) })).rejects.toThrow();
  });
});

describe('Jeûne : écran', () => {
  const EMPTY: FastingState = { active: null, history: [], streak_days: 0, completed_count: 0, longest_minutes: 0 };

  it('masqué par défaut : l’écran propose de l’activer, avec l’avertissement', async () => {
    mockApi({ 'GET /api/auth/me': me(false) });
    renderAt('/jeune');
    expect(await screen.findByTestId('fasting-enable')).toBeInTheDocument();
    expect(screen.getByTestId('fasting-warning')).toHaveTextContent('médecin');
  });

  it('16:8 : démarrage gardé localement (survit au rechargement) puis envoyé au serveur', async () => {
    let started: FastStartRequest | null = null;
    let state = EMPTY;
    mockApi({
      'GET /api/auth/me': me(true),
      'GET /api/fasts': () => ({ status: 200, body: state }),
      'POST /api/fasts': (init) => {
        started = bodyOf(init);
        const f: Fast = { id: 3, ...started!, started_at: started!.started_at!, ended_at: null, notify: false, completed: false };
        state = { ...EMPTY, active: f };
        return { status: 201, body: f };
      },
    });
    const user = userEvent.setup();
    renderAt('/jeune');
    await user.click(await screen.findByTestId('fasting-preset-16:8'));
    expect(screen.getByText('16 h de jeûne, puis 8 h pour manger.')).toBeInTheDocument();
    await user.click(screen.getByTestId('fasting-start'));
    expect(await screen.findByTestId('fasting-active')).toBeInTheDocument();
    expect(screen.getByTestId('fasting-elapsed')).toHaveTextContent(/^00:00:0\d$/);
    await waitFor(() => expect(started).toMatchObject({ preset: '16:8', target_minutes: 960 }));
    await waitFor(() => expect(loadLocalFast()).toMatchObject({ id: 3, preset: '16:8', ended_at: null }));
  });

  it('hors ligne : le jeûne en cours vient du stockage local', async () => {
    saveLocalFast({ client_id: 'c9', id: null, started_at: new Date(Date.now() - 2 * 3600_000).toISOString(), target_minutes: 960, preset: '16:8', notify: false, ended_at: null });
    mockApi({
      'GET /api/auth/me': me(true),
      'GET /api/fasts': () => ({ status: 503, body: { error: { code: 'NETWORK', message: 'Hors ligne' } } }),
      'POST /api/fasts': () => ({ status: 503, body: { error: { code: 'NETWORK', message: 'Hors ligne' } } }),
    });
    renderAt('/jeune');
    expect(await screen.findByTestId('fasting-elapsed')).toHaveTextContent(/^02:00:/);
    expect(screen.getByTestId('fasting-pending')).toBeInTheDocument();
  });
});

// ───────────── Plats ─────────────

const QUICHE: Food = {
  id: 501,
  source: 'ciqual',
  source_id: '25405',
  barcode: null,
  name: 'Quiche lorraine, préemballée',
  brand: null,
  category: 'Tartes salées',
  serving_g: null,
  serving_label: null,
  serving_source: null,
  dish: true,
  micros: {},
  favorite: false,
  ...P100,
  kcal: 268,
};

describe('Recherche « Restaurant / plats »', () => {
  it('liste les plats, puis filtre ; la fiche cite la source Ciqual', async () => {
    const urls: string[] = [];
    mockApi({
      'GET /api/auth/me': me(),
      'GET /api/foods/recent': () => ({ status: 200, body: [] }),
      'GET /api/foods/favorites': () => ({ status: 200, body: [] }),
      'GET /api/foods/dishes': (_i, url) => {
        urls.push(url);
        return { status: 200, body: { items: [QUICHE], offline: false } };
      },
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${TODAY}&repas=lunch`);
    await user.click(await screen.findByTestId('search-scope-dishes'));
    const row = await screen.findByText('Quiche lorraine, préemballée');
    expect(screen.getByText('Ciqual')).toBeInTheDocument();
    await user.type(screen.getByTestId('food-search-input'), 'quiche');
    await waitFor(() => expect(urls.at(-1)).toContain('q=quiche'));
    await user.click(row);
    expect(await screen.findByTestId('qty-source-note')).toHaveTextContent('Ciqual 2025 (ANSES)');
    expect(screen.getByTestId('qty-source-note')).toHaveTextContent('Pas de portion officielle');
  });
});

// ───────────── Mémoire des corrections photo ─────────────

describe('Photo : corrigé d’après vos habitudes', () => {
  it('badge et annulation ; à l’ajout, la correction annulée est oubliée', async () => {
    let learned: PhotoLearnItem[] | null = null;
    const analysis: PhotoAnalysis = {
      description: 'Assiette de riz',
      notes: '',
      items: [
        {
          name: 'Risotto aux champignons',
          quantity_g: 270,
          confidence: 'high',
          per100: { ...P100, kcal: 166 },
          food_id: null,
          memory: { original: { name: 'Riz blanc cuit', quantity_g: 180, per100: { ...P100, kcal: 130 } }, replaced: true, quantity_factor: 1.5 },
        },
      ],
    };
    mockApi({
      'GET /api/auth/me': me(),
      'GET /api/foods/recent': () => ({ status: 200, body: [] }),
      'GET /api/foods/favorites': () => ({ status: 200, body: [] }),
      'POST /api/ai/analyze-photo': () => ({ status: 200, body: analysis }),
      'POST /api/diary/entries/batch': () => ({ status: 201, body: [entry({ id: 30 })] }),
      'POST /api/photo-memory/learn': (init) => {
        learned = bodyOf<{ items: PhotoLearnItem[] }>(init).items;
        return { status: 200, body: { learned: 0, forgotten: 1 } };
      },
      [`GET /api/diary/${TODAY}`]: () => ({ status: 200, body: day([]) }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${TODAY}&repas=dinner`);
    await user.click(await screen.findByTestId('add-tab-photo'));
    await user.upload(screen.getByTestId('photo-input'), new File(['x'], 'repas.jpg', { type: 'image/jpeg' }));
    const badge = await screen.findByTestId('photo-item-memory');
    expect(badge).toHaveTextContent('Corrigé d’après vos habitudes');
    expect(screen.getByTestId('photo-item-name')).toHaveValue('Risotto aux champignons');
    await user.click(within(badge).getByTestId('photo-item-memory-undo'));
    expect(screen.getByTestId('photo-item-name')).toHaveValue('Riz blanc cuit');
    expect(screen.queryByTestId('photo-item-memory')).toBeNull();
    await user.click(screen.getByTestId('photo-submit'));
    await waitFor(() =>
      expect(learned).toEqual([
        { ai_name: 'Riz blanc cuit', ai_quantity_g: 180, name: 'Riz blanc cuit', quantity_g: 180, food_id: null, per100: { ...P100, kcal: 130 }, undone: true },
      ]),
    );
  });
});
