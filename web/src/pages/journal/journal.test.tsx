import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  DiaryDay,
  DiaryEntry,
  DiaryEntryInput,
  Food,
  FoodInput,
  Macros,
  MealFavoriteInput,
  PhotoAnalysis,
} from '@shared/types';
import { App, createQueryClient } from '../../App';
import { formatNumber, todayISO } from '../../lib/format';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';
import { aiFeaturesFixture, meFixture } from '../../test/accountFixtures';
import type { AiFeatureStatus } from '@shared/types';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));
vi.mock('../../lib/image', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../lib/image')>();
  return { ...mod, compressImage: vi.fn(async () => new Blob(['jpeg'], { type: 'image/jpeg' })) };
});

const DATE = '2026-11-28';
const TODAY = todayISO();
const num = (n: number) => formatNumber(n, 0);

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
const YOGHURT: Food = { ...APPLE, id: 11, source: 'off', name: 'Yogourt nature', brand: 'Emmi', serving_g: null, kcal: 65 };

function entry(over: Partial<DiaryEntry>): DiaryEntry {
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
    protein_g: 0.6,
    carbs_g: 22.8,
    fat_g: 0.4,
    ...over,
  };
}

function day(entries: DiaryEntry[]): DiaryDay {
  const sum = (k: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g') => entries.reduce((a, e) => a + e[k], 0);
  const meal = (m: string) => {
    const es = entries.filter((e) => e.meal === m);
    return { ...P100, kcal: es.reduce((a, e) => a + e.kcal, 0), protein_g: 0, carbs_g: 0, fat_g: 0 };
  };
  return {
    date: DATE,
    entries,
    water: [{ id: 5, date: DATE, ml: 500, created_at: '2026-11-28T08:00:00Z' }],
    totals: {
      ...P100,
      kcal: sum('kcal'),
      protein_g: sum('protein_g'),
      carbs_g: sum('carbs_g'),
      fat_g: sum('fat_g'),
      micros: { calcium_mg: 120, vit_c_mg: 8.5 },
      water_ml: 500,
    },
    byMeal: { breakfast: meal('breakfast'), lunch: meal('lunch'), dinner: meal('dinner'), snack: meal('snack') },
    targets: { kcal: 2000, protein_g: 130, carbs_g: 220, fat_g: 60, fiber_g: 28, water_ml: 2500 },
  };
}

const base = (aiEnabled = true, photo: Partial<AiFeatureStatus> = {}): Record<string, Handler> => ({
  'GET /api/auth/me': () => ({
    status: 200,
    body: meFixture({
      ai_features: aiFeaturesFixture({ photo: aiEnabled ? photo : { available: false, reason: 'disabled', ...photo } }),
    }),
  }),
  'GET /api/health': () => ({
    status: 200,
    body: { ok: true, version: 't', aiEnabled, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } },
  }),
  'GET /api/foods/recent': () => ({ status: 200, body: [APPLE] }),
  'GET /api/foods/favorites': () => ({ status: 200, body: [] }),
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

beforeEach(() => {
  // jsdom n'implémente pas les URL d'objets (aperçu de la photo).
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('Page Journal', () => {
  it('affiche le jour, les repas, l’eau et modifie une entrée', async () => {
    let putBody: unknown = null;
    const entries = [entry({}), entry({ id: 2, meal: 'snack', name: 'Ajout rapide', origin: 'quick', kcal: 300 })];
    mockApi({
      ...base(),
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day(entries) }),
      'PUT /api/diary/entries/1': (init) => {
        putBody = bodyOf(init);
        return { status: 200, body: entries[0] };
      },
    });
    const user = userEvent.setup();
    renderAt(`/journal?date=${DATE}`);

    expect(await screen.findByTestId('journal-day-kcal')).toHaveTextContent(`404/ ${num(2000)} kcal`);
    expect(screen.getByTestId('journal-meal-total-breakfast')).toHaveTextContent('104');
    expect(screen.getByTestId('journal-meal-total-snack')).toHaveTextContent('300');
    expect(screen.getByTestId('journal-meal-total-lunch')).toHaveTextContent('0');
    expect(screen.getAllByTestId('journal-entry')).toHaveLength(2);
    expect(screen.getByTestId('journal-water-total')).toHaveTextContent('500');

    // Navigation de date
    await user.click(screen.getByTestId('journal-date-next'));
    expect(window.location.search).toBe('?date=2026-11-29');
    await user.click(screen.getByTestId('journal-date-prev'));
    expect(window.location.search).toBe(`?date=${DATE}`);

    // Édition : aperçu en direct puis enregistrement (quantité + repas)
    await user.click((await screen.findAllByTestId('journal-entry'))[0]!);
    const qty = await screen.findByTestId('entry-qty');
    await user.clear(qty);
    await user.type(qty, '300');
    expect(screen.getByTestId('entry-preview-kcal')).toHaveTextContent('156');
    await user.click(screen.getByTestId('meal-choice-lunch'));
    await user.click(screen.getByTestId('entry-save'));
    await waitFor(() => expect(putBody).toEqual({ meal: 'lunch', quantity_g: 300 }));
  });

  it('enregistre un repas en favori depuis le menu du repas', async () => {
    let favBody: MealFavoriteInput | null = null;
    mockApi({
      ...base(),
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([entry({})]) }),
      'POST /api/meal-favorites': (init) => {
        favBody = bodyOf<MealFavoriteInput>(init);
        return { status: 201, body: { id: 1, ...favBody, totals: P100, created_at: '' } };
      },
    });
    const user = userEvent.setup();
    renderAt(`/journal?date=${DATE}`);
    await user.click(await screen.findByTestId('journal-menu-breakfast'));
    await user.click(screen.getByTestId('meal-save-favorite'));
    await user.click(screen.getByRole('button', { name: 'Enregistrer le favori' }));
    await waitFor(() => expect(favBody).not.toBeNull());
    expect(favBody!.meal).toBe('breakfast');
    expect(favBody!.items).toEqual([{ food_id: 10, name: 'Pomme, crue', quantity_g: 200, per100: P100 }]);
  });

  it('affiche les détails nutritionnels (micronutriments)', async () => {
    mockApi({ ...base(), [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([entry({})]) }) });
    renderAt(`/journal/${DATE}/details`);
    const micros = await screen.findByTestId('details-micros');
    expect(within(micros).getByText('Calcium').parentElement).toHaveTextContent('120 mg');
    expect(within(micros).getByText('Vitamine C').parentElement).toHaveTextContent('8,5 mg');
    expect(within(micros).getByText('Fer').parentElement).toHaveTextContent('–');
  });
});

describe('Ajout d’aliments', () => {
  it('recherche → quantité → ajout au repas', async () => {
    let posted: DiaryEntryInput | null = null;
    const searchUrls: string[] = [];
    mockApi({
      ...base(),
      'GET /api/foods/search': (_i, url) => {
        searchUrls.push(url);
        return { status: 200, body: { items: [APPLE, YOGHURT], offline: true } };
      },
      'POST /api/diary/entries': (init) => {
        posted = bodyOf<DiaryEntryInput>(init);
        return { status: 201, body: entry({ name: APPLE.name }) };
      },
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);

    expect(await screen.findByRole('heading', { name: 'Ajouter au dîner' })).toBeInTheDocument();
    // Sans requête : récents
    expect(await screen.findByText('Récents')).toBeInTheDocument();
    await user.type(screen.getByTestId('food-search-input'), 'pom');
    await waitFor(() => expect(screen.getByTestId('search-offline')).toBeInTheDocument(), { timeout: 3000 });
    expect(searchUrls).toEqual(['/api/foods/search?q=pom&limit=30']);
    expect(screen.getByText('Open Food Facts ne répond pas : seuls les aliments enregistrés ici sont proposés.')).toBeInTheDocument();
    const results = screen.getAllByTestId('food-result');
    expect(results).toHaveLength(2);
    expect(results[1]).toHaveTextContent('OFF');

    await user.click(results[0]!);
    const qty = await screen.findByTestId('qty-input');
    expect(qty).toHaveValue('150'); // portion par défaut
    expect(screen.getByTestId('qty-preview-kcal')).toHaveTextContent('78');
    await user.click(screen.getByRole('button', { name: /^200\sg$/ }));
    expect(screen.getByTestId('qty-preview-kcal')).toHaveTextContent('104');
    await user.clear(qty);
    await user.type(qty, '250');
    expect(screen.getByTestId('qty-preview-kcal')).toHaveTextContent('130');
    expect(screen.getByTestId('qty-submit')).toHaveTextContent('Ajouter au dîner');
    await user.click(screen.getByTestId('qty-submit'));

    await waitFor(() => expect(window.location.pathname).toBe('/journal'));
    expect(window.location.search).toBe(`?date=${DATE}`);
    expect(posted).toEqual({ date: DATE, meal: 'lunch', quantity_g: 250, food_id: 10, origin: 'search' });
    expect(await screen.findByText('« Pomme, crue » ajouté au dîner.')).toBeInTheDocument();
  });

  it('saisie manuelle : valeurs pour la quantité converties pour 100 g', async () => {
    let posted: DiaryEntryInput | null = null;
    mockApi({
      ...base(),
      'POST /api/diary/entries': (init) => {
        posted = bodyOf<DiaryEntryInput>(init);
        return { status: 201, body: entry({}) };
      },
      [`GET /api/diary/${TODAY}`]: () => ({ status: 200, body: { ...day([]), date: TODAY } }),
    });
    const user = userEvent.setup();
    renderAt('/journal/ajouter?repas=dinner');
    await user.click(await screen.findByTestId('add-tab-manual'));
    await user.click(screen.getByTestId('manual-submit'));
    expect(screen.getByText('Indiquez le nom de l’aliment.')).toBeInTheDocument();

    await user.type(screen.getByTestId('manual-name'), 'Lasagnes maison');
    await user.clear(screen.getByTestId('manual-qty'));
    await user.type(screen.getByTestId('manual-qty'), '250');
    await user.type(screen.getByTestId('manual-kcal'), '400');
    await user.type(screen.getByTestId('manual-protein'), '20');
    await user.type(screen.getByTestId('manual-carbs'), '35');
    await user.type(screen.getByTestId('manual-fat'), '18,5');
    expect(screen.getByTestId('manual-preview-kcal')).toHaveTextContent('400');
    await user.click(screen.getByTestId('manual-submit'));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted).toEqual({
      date: TODAY,
      meal: 'dinner',
      quantity_g: 250,
      name: 'Lasagnes maison',
      origin: 'manual',
      per100: { kcal: 160, protein_g: 8, carbs_g: 14, fat_g: 7.4, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
    });
  });

  it('code-barres inconnu → création de l’aliment puis ajout', async () => {
    let created: FoodInput | null = null;
    let posted: DiaryEntryInput | null = null;
    mockApi({
      ...base(),
      'GET /api/foods/barcode/7610000000001': () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Produit introuvable.' } } }),
      'POST /api/foods': (init) => {
        created = bodyOf<FoodInput>(init);
        return { status: 201, body: { ...APPLE, id: 77, source: 'custom', name: created.name } };
      },
      'POST /api/diary/entries': (init) => {
        posted = bodyOf<DiaryEntryInput>(init);
        return { status: 201, body: entry({}) };
      },
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=snack`);
    await user.click(await screen.findByTestId('add-tab-scan'));
    // jsdom : pas de caméra → message explicatif, saisie manuelle en repli.
    expect(await screen.findByTestId('scan-problem')).toBeInTheDocument();
    await user.type(screen.getByTestId('barcode-manual-input'), '123');
    await user.click(screen.getByTestId('barcode-manual-submit'));
    expect(screen.getByText('Code-barres incorrect : il faut 8 à 14 chiffres.')).toBeInTheDocument();
    await user.clear(screen.getByTestId('barcode-manual-input'));
    await user.type(screen.getByTestId('barcode-manual-input'), '7610000000001');
    await user.click(screen.getByTestId('barcode-manual-submit'));
    await user.click(await screen.findByTestId('scan-create'));

    expect(screen.getByTestId('manual-save-food')).toBeChecked();
    await user.type(screen.getByTestId('manual-name'), 'Barre céréales');
    await user.clear(screen.getByTestId('manual-qty'));
    await user.type(screen.getByTestId('manual-qty'), '25');
    await user.type(screen.getByTestId('manual-kcal'), '420'); // pour 100 g (étiquette)
    await user.click(screen.getByTestId('manual-submit'));
    await waitFor(() => expect(posted).not.toBeNull());
    expect(created).toMatchObject({ name: 'Barre céréales', barcode: '7610000000001', kcal: 420, protein_g: 0 });
    expect(posted).toEqual({ date: DATE, meal: 'snack', quantity_g: 25, food_id: 77, origin: 'barcode' });
  });

  it('code-barres : Open Food Facts injoignable → message et saisie manuelle proposée', async () => {
    mockApi({
      ...base(),
      'GET /api/foods/barcode/7610000000001': () => ({
        status: 503,
        body: { error: { code: 'UPSTREAM_UNAVAILABLE', message: 'Open Food Facts est injoignable.' } },
      }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=snack`);
    await user.click(await screen.findByTestId('add-tab-scan'));
    await user.type(screen.getByTestId('barcode-manual-input'), '7610000000001');
    await user.click(screen.getByTestId('barcode-manual-submit'));
    expect(await screen.findByTestId('scan-error')).toHaveTextContent('Open Food Facts ne répond pas pour le moment.');
    await user.click(screen.getByTestId('scan-error-create'));
    expect(screen.getByTestId('add-tab-manual')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('7610000000001')).toBeInTheDocument();
    expect(screen.getByTestId('manual-save-food')).toBeChecked();
  });

  it('photo : pas d’attribut capture (choix appareil photo / photothèque sur iOS), erreur précise du serveur', async () => {
    mockApi({
      ...base(),
      'POST /api/ai/analyze-photo': () => ({
        status: 503,
        body: { error: { code: 'AI_ERROR', message: 'Clé API Anthropic refusée : vérifiez ANTHROPIC_API_KEY.' } },
      }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    await user.click(await screen.findByTestId('add-tab-photo'));
    const input = screen.getByTestId('photo-input');
    expect(input).not.toHaveAttribute('capture');
    expect(input).toHaveAttribute('accept', 'image/*');
    expect(screen.getByTestId('photo-pick')).toHaveTextContent('Prendre ou choisir une photo');
    await user.upload(input, new File(['x'], 'repas.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByTestId('photo-error')).toHaveTextContent('Clé API Anthropic refusée');
  });

  const ANALYSIS: PhotoAnalysis = {
    description: 'Assiette de pâtes à la sauce tomate',
    notes: 'Quantité de sauce incertaine.',
    items: [
      { name: 'Pâtes cuites', quantity_g: 200, per100: { ...P100, kcal: 150, protein_g: 5, carbs_g: 30, fat_g: 1 }, confidence: 'high' },
      { name: 'Sauce tomate', quantity_g: 100, per100: { ...P100, kcal: 50, protein_g: 1, carbs_g: 8, fat_g: 2 }, confidence: 'medium' },
      { name: 'Parmesan', quantity_g: 10, per100: { ...P100, kcal: 400, protein_g: 33, carbs_g: 0, fat_g: 29 }, confidence: 'low' },
    ],
  };

  it('photo : analyse, édition, suppression, ajout manuel puis ajout groupé', async () => {
    let batch: { entries: DiaryEntryInput[] } | null = null;
    let uploaded: FormData | null = null;
    mockApi({
      ...base(),
      'POST /api/ai/analyze-photo': (init) => {
        uploaded = init?.body as FormData;
        return { status: 200, body: ANALYSIS };
      },
      'POST /api/diary/entries/batch': (init) => {
        batch = bodyOf(init);
        return { status: 201, body: batch!.entries.map((_, i) => entry({ id: i + 1 })) };
      },
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=dinner`);
    await user.click(await screen.findByTestId('add-tab-photo'));
    await user.upload(screen.getByTestId('photo-input'), new File(['x'], 'repas.heic', { type: 'image/heic' }));

    expect(await screen.findByText('Assiette de pâtes à la sauce tomate')).toBeInTheDocument();
    expect(uploaded).toBeInstanceOf(FormData);
    expect((uploaded as unknown as FormData).get('photo')).toBeInstanceOf(Blob);
    expect(screen.getAllByTestId('photo-item')).toHaveLength(3);
    expect(screen.getByText('Confiance faible')).toBeInTheDocument();
    // 300 + 50 + 40
    expect(screen.getByTestId('photo-total-kcal')).toHaveTextContent('390');

    // Modifier la quantité de pâtes : 250 g → 375 kcal
    const [pasta] = screen.getAllByTestId('photo-item');
    const qty = within(pasta!).getByTestId('photo-item-qty');
    await user.clear(qty);
    await user.type(qty, '250');
    expect(screen.getByTestId('photo-total-kcal')).toHaveTextContent('465');
    // Supprimer le parmesan
    await user.click(within(screen.getAllByTestId('photo-item')[2]!).getByTestId('photo-item-remove'));
    expect(screen.getByTestId('photo-total-kcal')).toHaveTextContent('425');
    // Ajouter un élément manuel
    await user.click(screen.getByTestId('photo-add-item'));
    const added = screen.getAllByTestId('photo-item')[2]!;
    await user.type(within(added).getByTestId('photo-item-name'), 'Salade verte');
    const k = within(added).getByTestId('photo-item-kcal100');
    await user.clear(k);
    await user.type(k, '15');
    expect(screen.getByTestId('photo-total-kcal')).toHaveTextContent('440');

    await user.click(screen.getByTestId('photo-submit'));
    await waitFor(() => expect(batch).not.toBeNull());
    expect(batch!.entries.map((e) => [e.name, e.quantity_g, e.per100?.kcal, e.origin, e.meal, e.date])).toEqual([
      ['Pâtes cuites', 250, 150, 'photo', 'dinner', DATE],
      ['Sauce tomate', 100, 50, 'photo', 'dinner', DATE],
      ['Salade verte', 100, 15, 'photo', 'dinner', DATE],
    ]);
    await waitFor(() => expect(window.location.pathname).toBe('/journal'));
  });

  it.each([
    ['AI_UNRECOGNIZED', 422, /Aucun aliment reconnu.*plus nette/],
    ['AI_QUOTA', 429, /^Plus d’analyses cette semaine/],
    ['AI_DISABLED', 503, /assistant photo n’est pas disponible.*recherche ou la saisie à la main/],
  ])('photo : erreur %s', async (code, status, message) => {
    mockApi({
      ...base(),
      'POST /api/ai/analyze-photo': () => ({ status, body: { error: { code, message: 'serveur' } } }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    await user.click(await screen.findByTestId('add-tab-photo'));
    await user.upload(screen.getByTestId('photo-input'), new File(['x'], 'p.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByTestId('photo-error')).toHaveTextContent(message);
    expect(screen.queryByTestId('photo-submit')).not.toBeInTheDocument();
  });

  it('photo : erreur réseau', async () => {
    mockApi(base());
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    await user.click(await screen.findByTestId('add-tab-photo'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await user.upload(screen.getByTestId('photo-input'), new File(['x'], 'p.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByTestId('photo-error')).toHaveTextContent('Pas de connexion Internet');
  });

  it('masque l’onglet Photo si l’IA est désactivée', async () => {
    mockApi(base(false));
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    expect(await screen.findByTestId('add-tab-search')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('add-tab-photo')).not.toBeInTheDocument());
    expect(screen.getByTestId('add-tab-favorites')).toBeInTheDocument();
  });

  it('onglet Photo en dernier, quota restant affiché avant l’action', async () => {
    mockApi(base(true, { used: 1, limit: 3, period: 'week' }));
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    await screen.findByTestId('add-tab-photo');
    const tabs = screen.getAllByRole('tab').map((t) => t.getAttribute('data-testid'));
    expect(tabs).toEqual(['add-tab-search', 'add-tab-scan', 'add-tab-manual', 'add-tab-favorites', 'add-tab-photo']);
    await user.click(screen.getByTestId('add-tab-photo'));
    expect(await screen.findByTestId('ai-remaining')).toHaveTextContent('2 analyses restantes cette semaine');
    expect(screen.getByTestId('ai-supporter-hint')).toHaveTextContent('Les personnes qui soutiennent l’app ont plus d’analyses.');
    expect(screen.getByTestId('photo-pick')).toBeInTheDocument();
  });

  it('onglet Photo jamais visible pendant le chargement de la session', async () => {
    let release: (() => void) | null = null;
    const gate = new Promise<void>((r) => (release = r));
    const routes = base();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input).split('?')[0];
        if (url === '/api/auth/me') await gate;
        const h = routes[`${init?.method ?? 'GET'} ${url}`];
        const r = h ? h(init, String(input)) : { status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } };
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    // RequireAuth affiche le chargement : l'onglet ne peut pas apparaître.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('add-tab-photo')).not.toBeInTheDocument();
    release!();
    expect(await screen.findByTestId('add-tab-photo')).toBeInTheDocument();
  });

  it.each([
    ['quota', /^Plus d’analyses aujourd’hui, renouvelées le /],
    ['budget', /L’assistant photo fait une pause ce mois-ci/],
    ['email_unverified', /Vérifiez votre e-mail pour utiliser l’assistant/],
  ] as const)('photo indisponible (%s) : message positif et alternatives directes', async (reason, message) => {
    mockApi(base(true, { available: false, reason, period: 'day', used: 3, limit: 3 }));
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    const tab = await screen.findByTestId('add-tab-photo');
    expect(tab).toHaveAttribute('data-disabled', 'true');
    await user.click(tab);
    const panel = await screen.findByTestId('ai-unavailable');
    expect(panel).toHaveTextContent(message);
    expect(screen.queryByTestId('photo-pick')).not.toBeInTheDocument();
    for (const kind of ['search', 'scan', 'manual', 'favorites']) expect(screen.getByTestId(`ai-alternative-${kind}`)).toBeInTheDocument();
    await user.click(screen.getByTestId('ai-alternative-manual'));
    expect(screen.getByTestId('add-tab-manual')).toHaveAttribute('aria-selected', 'true');
  });

  it('masque l’onglet Photo si l’IA n’est pas configurée', async () => {
    mockApi(base(false, { reason: 'not_configured' }));
    renderAt(`/journal/ajouter?date=${DATE}&repas=lunch`);
    expect(await screen.findByTestId('add-tab-search')).toBeInTheDocument();
    expect(screen.queryByTestId('add-tab-photo')).not.toBeInTheDocument();
  });

  it('favoris : ajoute un repas favori au repas choisi', async () => {
    let logged: unknown = null;
    mockApi({
      ...base(),
      'GET /api/meal-favorites': () => ({
        status: 200,
        body: [
          {
            id: 4,
            name: 'Petit-déj habituel',
            meal: 'breakfast',
            items: [{ food_id: 10, name: 'Pomme, crue', quantity_g: 150, per100: P100 }],
            totals: { ...P100, kcal: 78 },
            created_at: '',
          },
        ],
      }),
      'GET /api/recipes': () => ({ status: 200, body: [] }),
      'POST /api/meal-favorites/4/log': (init) => {
        logged = bodyOf(init);
        return { status: 201, body: [entry({})] };
      },
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: day([]) }),
    });
    const user = userEvent.setup();
    renderAt(`/journal/ajouter?date=${DATE}&repas=breakfast`);
    await user.click(await screen.findByTestId('add-tab-favorites'));
    await user.click(await screen.findByTestId('meal-favorite-row'));
    await user.click(screen.getByTestId('meal-favorite-log'));
    await waitFor(() => expect(logged).toEqual({ date: DATE, meal: 'breakfast' }));
  });
});
