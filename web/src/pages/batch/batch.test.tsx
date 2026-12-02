import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { BatchPlanRequest, DiaryDay, DiaryEntry, KitchenSettings } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { setBatchPollInterval } from '../../api/batch';
import { CSRF_HEADER, CSRF_VALUE } from '../../api/client';
import { resetBatchStore } from '../../lib/batchStore';
import { formatNumber, todayISO } from '../../lib/format';
import { memoryKV } from '../../lib/workoutStore';
import { bodyOf, json, mockApi, type Handler } from '../../test/mockApi';
import { KITCHEN, M, plan, recipe, slot, summary } from '../../test/batchFixtures';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const ME: Handler = () => ({ status: 200, body: { authenticated: true, onboarded: true } });
const TARGETS = { kcal: 2210, protein_g: 150, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2500 };
const n0 = (v: number) => formatNumber(v, 0);

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const headerOf = (init: RequestInit | undefined, name: string) => new Headers(init?.headers).get(name);

beforeEach(() => {
  localStorage.clear();
  resetBatchStore(memoryKV());
  setBatchPollInterval(30);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Batch cooking — formulaire', () => {
  it('pré-remplit les appareils, affiche les objectifs par repas et envoie la demande', async () => {
    let posted: BatchPlanRequest | null = null;
    let csrf: string | null = null;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/profile': () => ({ status: 200, body: { profile: { targets: TARGETS } } }),
      'POST /api/batch/plans': (init) => {
        posted = bodyOf<BatchPlanRequest>(init);
        csrf = headerOf(init, CSRF_HEADER);
        return { status: 202, body: { plan: summary({ id: 42, status: 'queued', progress: 0 }) } };
      },
      'GET /api/batch/plans/42': () => ({ status: 200, body: plan({ id: 42, status: 'searching', progress: 10 }) }),
      'GET /api/batch/library': () => ({ status: 200, body: [recipe(), recipe({ id: 12, title: 'Gratin' })] }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/nouveau');

    await waitFor(() => expect(screen.getByTestId('batch-appliance-microwave')).toHaveAttribute('aria-pressed', 'true'));
    // Noms suisses : dîner (midi) et souper (soir) cochés par défaut.
    expect(screen.getByTestId('batch-meal-lunch')).toHaveTextContent('Dîner');
    expect(screen.getByTestId('batch-meal-dinner')).toHaveTextContent('Souper');
    const targets = await screen.findByTestId('batch-meal-targets');
    await waitFor(() => expect(targets).toHaveTextContent(`${n0(774)} kcal`)); // 35 % de 2210
    expect(targets).toHaveTextContent(`${n0(663)} kcal`); // 30 %
    expect(screen.getByText(/Le plan utilise les recettes de votre bibliothèque/)).toBeInTheDocument();
    // Plus de recherche automatique : aucun interrupteur « Inclure ma bibliothèque ».
    expect(screen.queryByTestId('batch-use-library')).not.toBeInTheDocument();

    await user.selectOptions(screen.getByTestId('batch-days'), '3');
    await user.click(screen.getByTestId('batch-meal-breakfast'));
    await user.selectOptions(screen.getByTestId('batch-recipe-count'), '4');
    const notice = await screen.findByTestId('batch-library-notice');
    expect(notice).toHaveTextContent('Votre bibliothèque contient 2 recettes pour 4 demandées');
    expect(within(notice).getByTestId('batch-import-link')).toHaveAttribute('href', '/nutrition/batch/bibliotheque');
    await user.click(screen.getByTestId('batch-same-dish'));
    fireEvent.change(screen.getByTestId('batch-session-minutes'), { target: { value: '150' } });
    expect(screen.getByTestId('batch-session-minutes-value')).toHaveTextContent('2 h 30');
    fireEvent.change(screen.getByTestId('batch-session-minutes'), { target: { value: '120' } });
    expect(screen.getByTestId('batch-session-minutes-value')).toHaveTextContent('2 h');
    await user.click(screen.getByTestId('batch-diet-vegetarian'));
    await user.type(screen.getByTestId('batch-exclusion-input'), 'champignons{Enter}');
    expect(screen.getByRole('button', { name: 'Retirer « champignons »' })).toBeInTheDocument();
    await user.type(screen.getByTestId('batch-wish-input'), 'curry, lentilles'); // pris en compte à l'envoi
    await user.selectOptions(screen.getByTestId('batch-extra-people'), '2');
    await user.click(screen.getByTestId('batch-appliance-microwave'));
    await user.click(screen.getByTestId('batch-appliance-air_fryer'));
    await user.click(screen.getByTestId('batch-submit'));

    await waitFor(() => expect(window.location.pathname).toBe('/nutrition/batch/42'));
    expect(csrf).toBe(CSRF_VALUE);
    expect(posted).toEqual({
      start_date: todayISO(),
      days: 3,
      meals: ['breakfast', 'lunch', 'dinner'],
      recipe_count: 4,
      same_dish_lunch_dinner: false,
      max_session_minutes: 120,
      max_recipe_minutes: 90,
      diet: ['vegetarian'],
      exclusions: ['champignons'],
      wishes: ['curry', 'lentilles'],
      extra_people: 2,
      appliances: ['oven', 'hob', 'air_fryer'],
      use_library: true,
    });
    expect(await screen.findByTestId('batch-progress')).toBeInTheDocument();
  });

  it('refuse un plan sans repas', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/profile': () => ({ status: 200, body: { profile: null } }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/nouveau');
    await user.click(await screen.findByTestId('batch-meal-lunch'));
    await user.click(screen.getByTestId('batch-meal-dinner'));
    await user.click(screen.getByTestId('batch-submit'));
    expect(await screen.findByTestId('batch-form-error')).toHaveTextContent('Choisissez au moins un repas.');
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });
});

describe('Batch cooking — suivi et plan', () => {
  it('interroge le plan jusqu’à « done » puis affiche les 4 onglets', async () => {
    let calls = 0;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => {
        calls++;
        if (calls === 1) return { status: 200, body: plan({ status: 'searching', progress: 20, message: 'Recherche sur marmiton.org…' }) };
        if (calls === 2) return { status: 200, body: plan({ status: 'computing', progress: 80, message: 'Calcul des portions…' }) };
        return { status: 200, body: plan() };
      },
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7');

    const progress = await screen.findByTestId('batch-progress');
    expect(within(progress).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '20');
    expect(within(progress).getByText('Recherche sur marmiton.org…')).toBeInTheDocument();
    expect(within(progress).getByText(/Vous pouvez quitter/)).toBeInTheDocument();

    // Plan prêt : onglets
    expect(await screen.findByTestId('batch-tab-plan', {}, { timeout: 3000 })).toHaveAttribute('aria-selected', 'true');
    expect(calls).toBeGreaterThanOrEqual(3);
    const n = calls;
    await new Promise((r) => setTimeout(r, 100));
    expect(calls).toBe(n); // plus d'interrogation une fois terminé

    // Plan : jours → repas → plat, statuts, avertissements, sources
    const items = screen.getAllByTestId('batch-plan-item');
    expect(items).toHaveLength(4);
    expect(items[0]).toHaveTextContent('Dîner');
    expect(items[0]).toHaveTextContent('Curry de lentilles corail');
    expect(items[0]).toHaveTextContent('420 g');
    expect(items[0]).toHaveTextContent(`${n0(504)} kcal`);
    expect(items[0]).toHaveTextContent('Prévu');
    expect(items[1]).toHaveTextContent('Souper');
    expect(items[1]).toHaveTextContent('Ajouté');
    expect(items[2]).toHaveTextContent('Ignoré');
    expect(screen.getByTestId('batch-warnings')).toHaveTextContent('Une seule recette trouvée');
    expect(screen.getByTestId('batch-sources')).toHaveTextContent('bettybossi.ch');
    expect(screen.getByTestId('batch-sources')).toHaveTextContent('indisponible');

    // Recettes
    await user.click(screen.getByTestId('batch-tab-recipes'));
    const recipes = screen.getAllByTestId('batch-recipe');
    expect(recipes).toHaveLength(2);
    const curry = recipes[0]!;
    const link = within(curry).getByTestId('batch-recipe-source');
    expect(link).toHaveAttribute('href', 'https://www.marmiton.org/recettes/recette_curry-de-lentilles_1.aspx');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(within(curry).getByText('2 oignons émincés')).toBeInTheDocument();
    expect(within(curry).getByText('Oignon, cru')).toBeInTheDocument();
    expect(within(curry).getByText('poids estimé')).toBeInTheDocument();
    expect(within(curry).getByText('non compté')).toBeInTheDocument(); // pincée sans poids : sans effet sur la nutrition
    expect(within(curry).getByText('45 min')).toBeInTheDocument();
    const photo = within(curry).getByRole('img', { name: 'Photo : Curry de lentilles corail' });
    expect(photo).toHaveAttribute('loading', 'lazy');
    // Photo d'origine du site, sans Referer ni CORS.
    expect(photo).toHaveAttribute('src', 'https://assets.afcdn.com/recipe/20200101/curry_w600.jpg');
    expect(photo).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(photo).not.toHaveAttribute('crossorigin');
    // Ma portion : 420 g × 120 kcal/100 g = 504 kcal
    expect(within(curry).getByTestId('batch-recipe-portion')).toHaveTextContent(`${n0(504)} kcal`);
    expect(within(curry).getByText('92 %', { exact: false })).toBeInTheDocument();
    // Gratin sans image : illustration de repli
    expect(within(recipes[1]!).getByTestId('batch-recipe-noimage')).toBeInTheDocument();
    expect(screen.getAllByTestId('batch-recipe-replace')).toHaveLength(2);

    // Courses : par rayon, quantités métriques
    await user.click(screen.getByTestId('batch-tab-shopping'));
    expect(screen.getAllByTestId('shopping-item')).toHaveLength(4);
    expect(screen.getByTestId('shopping-remaining')).toHaveTextContent('3 articles restants');
    expect(screen.getByText(`${formatNumber(1.2, 2)} kg`)).toBeInTheDocument();
    expect(screen.getByText('2 pièces')).toBeInTheDocument();
    await user.click(screen.getByTestId('shopping-hide-checked'));
    expect(screen.getAllByTestId('shopping-item')).toHaveLength(3);

    // Session : ordre conseillé puis par recette
    await user.click(screen.getByTestId('batch-tab-session'));
    const steps = within(screen.getByTestId('batch-session-steps')).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('Gratin de courge');
    expect(steps[0]).toHaveTextContent('Préchauffer le four');
    await user.click(screen.getByTestId('batch-session-mode-recipe'));
    expect(screen.getByRole('heading', { name: 'Curry de lentilles corail' })).toBeInTheDocument();
  });

  it('affiche l’échec de génération avec le message du serveur', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/plans/7': () => ({ status: 200, body: plan({ status: 'failed', message: 'Aucune recette compatible avec « sans gluten ».' }) }),
    });
    renderAt('/nutrition/batch/7');
    expect(await screen.findByTestId('batch-failed')).toHaveTextContent('Aucune recette compatible avec « sans gluten ».');
  });

  it('« Remplacer cette recette » relance la génération', async () => {
    let replaced = false;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => ({ status: 200, body: replaced ? plan({ status: 'fetching', progress: 40 }) : plan() }),
      'POST /api/batch/plans/7/recipes/12/replace': () => {
        replaced = true;
        return { status: 202, body: summary({ status: 'queued', progress: 0 }) };
      },
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7?onglet=recipes');
    const buttons = await screen.findAllByTestId('batch-recipe-replace');
    await user.click(buttons[1]!);
    await user.click(screen.getByTestId('confirm-delete'));
    expect(await screen.findByTestId('batch-progress')).toBeInTheDocument();
    expect(replaced).toBe(true);
  });
});

describe('Batch cooking — liste des courses', () => {
  function shoppingRoutes(onPatch: (key: string, checked: boolean) => void) {
    return {
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => ({ status: 200, body: plan() }),
      'PATCH /api/batch/plans/7/shopping/lentilles': (init: RequestInit | undefined) => {
        const { checked } = bodyOf<{ checked: boolean }>(init);
        onPatch('lentilles', checked);
        return { status: 200, body: { key: 'lentilles', checked } };
      },
    } satisfies Record<string, Handler>;
  }

  it('coche de façon optimiste (PATCH avec en-tête CSRF)', async () => {
    const patches: Array<[string, boolean]> = [];
    const fetchMock = mockApi(shoppingRoutes((k, c) => patches.push([k, c])));
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7?onglet=shopping');
    const row = (await screen.findAllByTestId('shopping-item')).find((li) => li.textContent?.includes('Lentilles'))!;
    const box = within(row).getByTestId('shopping-check');
    await user.click(box);
    expect(box).toBeChecked();
    expect(screen.getByTestId('shopping-remaining')).toHaveTextContent('2 articles restants');
    await waitFor(() => expect(patches).toEqual([['lentilles', true]]));
    const call = fetchMock.mock.calls.find(([u, i]) => String(u).includes('/shopping/') && i?.method === 'PATCH');
    expect(headerOf(call?.[1], CSRF_HEADER)).toBe(CSRF_VALUE);
  });

  it('erreur serveur : la coche est annulée', async () => {
    mockApi({
      ...shoppingRoutes(() => undefined),
      'PATCH /api/batch/plans/7/shopping/lentilles': () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'Élément introuvable.' } } }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7?onglet=shopping');
    const row = (await screen.findAllByTestId('shopping-item')).find((li) => li.textContent?.includes('Lentilles'))!;
    await user.click(within(row).getByTestId('shopping-check'));
    expect(await screen.findByText('Élément introuvable.')).toBeInTheDocument();
    await waitFor(() => expect(within(row).getByTestId('shopping-check')).not.toBeChecked());
  });

  it('hors ligne : coche mise en file puis synchronisée au retour du réseau', async () => {
    const patches: Array<[string, boolean]> = [];
    mockApi(shoppingRoutes((k, c) => patches.push([k, c])));
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7?onglet=shopping');
    const row = (await screen.findAllByTestId('shopping-item')).find((li) => li.textContent?.includes('Lentilles'))!;

    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(await screen.findByTestId('shopping-offline')).toHaveTextContent('synchronisées au retour du réseau');
    await user.click(within(row).getByTestId('shopping-check'));
    expect(within(row).getByTestId('shopping-check')).toBeChecked();
    await new Promise((r) => setTimeout(r, 50));
    expect(patches).toEqual([]);

    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(patches).toEqual([['lentilles', true]]));
  });

  it('hors ligne au chargement : le dernier plan ouvert est servi depuis IndexedDB', async () => {
    mockApi(shoppingRoutes(() => undefined));
    const first = renderAt('/nutrition/batch/7?onglet=shopping');
    await screen.findAllByTestId('shopping-item');
    first.unmount();

    // Réseau coupé : fetch échoue.
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/auth/me') return json(200, { authenticated: true, onboarded: true });
      throw new TypeError('Failed to fetch');
    }));
    renderAt('/nutrition/batch/7?onglet=shopping');
    expect(await screen.findAllByTestId('shopping-item')).toHaveLength(4);
  });

  it('Partager : navigator.share avec le texte par rayon, sinon copie', async () => {
    mockApi(shoppingRoutes(() => undefined));
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/7?onglet=shopping');
    await user.click(await screen.findByTestId('shopping-share'));
    expect(share).toHaveBeenCalledTimes(1);
    const { text } = (share.mock.calls[0] as unknown as [{ text: string }])[0];
    expect(text).toContain('Fruits et légumes\n- Oignons : 2 pièces');
    expect(text.indexOf('Fruits et légumes')).toBeLessThan(text.indexOf('Épicerie'));
    expect(text).not.toContain('Crème entière'); // déjà cochée

    // Repli : pas de Web Share → presse-papiers
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true, writable: true });
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await user.click(screen.getByTestId('shopping-share'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Liste copiée dans le presse-papiers.')).toBeInTheDocument();
  });
});

describe('Batch cooking — bibliothèque seule', () => {
  it('bibliothèque vide : pas de plan, lien « Importer des recettes »', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/profile': () => ({ status: 200, body: { profile: null } }),
      'GET /api/batch/library': () => ({ status: 200, body: [] }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/nouveau');
    expect(await screen.findByTestId('batch-library-notice')).toHaveTextContent('Votre bibliothèque est vide');
    await user.click(screen.getByTestId('batch-submit'));
    expect(await screen.findByTestId('batch-form-error')).toHaveTextContent('importez d’abord quelques recettes');
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/batch/plans' && i?.method === 'POST')).toBe(false);
  });

  it('accueil : met en avant l’import par lien avec les sites acceptés', async () => {
    mockApi({ 'GET /api/auth/me': ME, 'GET /api/batch/plans': () => ({ status: 200, body: [] }) });
    renderAt('/nutrition/batch');
    const cta = await screen.findByTestId('batch-import-cta');
    expect(cta).toHaveTextContent('Importer une recette par lien');
    expect(cta).toHaveTextContent('Marmiton');
    expect(cta).toHaveAttribute('href', '/nutrition/batch/bibliotheque');
  });
});

describe('Batch cooking — contenu des sites', () => {
  it('HTML rendu comme texte, liens non https et images externes ignorés', async () => {
    const evil = recipe({
      title: '<img src=x onerror="alert(1)">Gratin piégé',
      source_url: 'javascript:alert(1)',
      image_url: 'https://evil.example/x.jpg',
      steps: ['<script>alert(2)</script>Mélanger'],
    });
    const http = recipe({ id: 13, title: 'Soupe', source_url: 'http://www.marmiton.org/soupe' });
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => ({ status: 200, body: plan({ recipes: [evil, http] }) }),
    });
    const { container } = renderAt('/nutrition/batch/7?onglet=recipes');
    expect(await screen.findByText('<img src=x onerror="alert(1)">Gratin piégé')).toBeInTheDocument();
    expect(screen.getByText('<script>alert(2)</script>Mélanger')).toBeInTheDocument();
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[src^="https://evil"]')).toBeNull();
    expect(screen.queryByTestId('batch-recipe-source')).toBeNull();
    expect(container.querySelector('a[href^="javascript:"]')).toBeNull();
    expect(container.querySelector('a[href^="http:"]')).toBeNull();
  });
});

describe('Batch cooking — bibliothèque', () => {
  it('import par lien : succès, puis détail', async () => {
    let posted: unknown = null;
    const imported = recipe({ id: 30, title: 'Chili sin carne' });
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/library': () => ({ status: 200, body: posted ? [imported] : [] }),
      'POST /api/batch/library': (init) => {
        posted = bodyOf(init);
        return { status: 201, body: imported };
      },
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/bibliotheque');
    expect(await screen.findByText('Bibliothèque vide')).toBeInTheDocument();
    await user.type(screen.getByTestId('library-url'), 'https://www.fooby.ch/fr/recettes/chili');
    await user.click(screen.getByTestId('library-import'));
    await waitFor(() => expect(window.location.pathname).toBe('/nutrition/batch/bibliotheque/30'));
    expect(posted).toEqual({ url: 'https://www.fooby.ch/fr/recettes/chili' });
    expect(await screen.findByRole('heading', { name: 'Chili sin carne' })).toBeInTheDocument();
  });

  it('import : domaine non autorisé (liste des sites) et page sans recette structurée', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/library': () => ({ status: 200, body: [recipe()] }),
      'POST /api/batch/library': () => ({
        status: 422,
        body: { error: { code: 'VALIDATION', message: 'Aucune recette structurée trouvée sur cette page.' } },
      }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/bibliotheque');
    expect(await screen.findAllByTestId('library-item')).toHaveLength(1);

    await user.type(screen.getByTestId('library-url'), 'https://www.exemple.com/recette');
    await user.click(screen.getByTestId('library-import'));
    expect(screen.getByTestId('library-error')).toHaveTextContent(
      'Ce site n’est pas pris en charge. Sites autorisés : Fooby, Betty Bossi, Swissmilk, Marmiton, CuisineAZ, Ricardo, 750g.',
    );
    expect(fetchMock.mock.calls.some(([, i]) => i?.method === 'POST')).toBe(false);

    await user.clear(screen.getByTestId('library-url'));
    await user.type(screen.getByTestId('library-url'), 'https://www.marmiton.org/recettes/');
    await user.click(screen.getByTestId('library-import'));
    expect(await screen.findByTestId('library-error')).toHaveTextContent('Aucune recette structurée trouvée sur cette page.');
  });

  it('import : domaine refusé par le serveur → liste des sites ajoutée', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/library': () => ({ status: 200, body: [] }),
      'POST /api/batch/library': () => ({ status: 400, body: { error: { code: 'VALIDATION', message: 'Domaine non autorisé.' } } }),
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/bibliotheque');
    await user.type(await screen.findByTestId('library-url'), 'https://www.750g.com/x.htm');
    await user.click(screen.getByTestId('library-import'));
    expect(await screen.findByTestId('library-error')).toHaveTextContent(/Domaine non autorisé\. Sites autorisés : Fooby/);
  });

  it('suppression avec confirmation', async () => {
    let deleted = false;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/library': () => ({ status: 200, body: deleted ? [] : [recipe()] }),
      'DELETE /api/batch/library/11': () => {
        deleted = true;
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderAt('/nutrition/batch/bibliotheque');
    await user.click(await screen.findByRole('button', { name: 'Supprimer « Curry de lentilles corail »' }));
    await user.click(screen.getByTestId('confirm-delete'));
    await waitFor(() => expect(screen.queryAllByTestId('library-item')).toHaveLength(0));
    expect(deleted).toBe(true);
  });
});

describe('Profil › Ma cuisine', () => {
  it('réordonne les rayons et coche les appareils', async () => {
    let saved: KitchenSettings | null = null;
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'PUT /api/batch/kitchen': (init) => {
        saved = bodyOf<KitchenSettings>(init);
        return { status: 200, body: saved };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/cuisine');
    expect(await screen.findByTestId('kitchen-appliance-oven')).toBeChecked();
    expect(screen.getByTestId('kitchen-appliance-grill')).not.toBeChecked();
    expect(screen.getByTestId('kitchen-aisle-up-fruits_legumes')).toBeDisabled();
    await user.click(screen.getByTestId('kitchen-aisle-up-epicerie')); // 5e → 4e
    await user.click(screen.getByTestId('kitchen-aisle-up-epicerie')); // → 3e
    await user.click(screen.getByTestId('kitchen-appliance-grill'));
    await user.click(screen.getByTestId('kitchen-appliance-microwave'));
    const rows = screen.getAllByTestId('kitchen-aisle');
    expect(rows[2]).toHaveTextContent('Épicerie');
    await user.click(screen.getByTestId('kitchen-save'));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(saved!.aisle_order.slice(0, 5)).toEqual(['fruits_legumes', 'viandes_poissons', 'epicerie', 'cremerie_oeufs', 'boulangerie']);
    expect(saved!.aisle_order).toHaveLength(10);
    expect(saved!.appliances).toEqual(['oven', 'hob', 'grill']);
    expect(await screen.findByText('Ma cuisine est enregistrée.')).toBeInTheDocument();
  });
});

describe('Journal — repas prévus', () => {
  const DATE = todayISO();
  const P = M(504, 29);
  function diaryDay(entries: DiaryEntry[]): DiaryDay {
    const kcal = entries.reduce((s, e) => s + e.kcal, 0);
    const zero = M(0, 0);
    return {
      date: DATE,
      entries,
      water: [],
      totals: { ...zero, kcal, micros: {}, water_ml: 0 },
      byMeal: { breakfast: zero, lunch: { ...zero, kcal }, dinner: zero, snack: zero },
      targets: TARGETS,
    };
  }
  const logged: DiaryEntry = {
    id: 99,
    date: DATE,
    meal: 'lunch',
    food_id: null,
    name: 'Curry de lentilles corail',
    quantity_g: 420,
    micros: {},
    per100: M(120, 7),
    origin: 'recipe',
    created_at: `${DATE}T11:00:00Z`,
    ...P,
  };

  it('affiche « Prévu » au dîner, « J’ai mangé ça » crée l’entrée et met à jour les totaux', async () => {
    let done = false;
    const s = { ...slot({ id: 5, date: DATE, meal: 'lunch' }), recipe_title: 'Curry de lentilles corail' };
    mockApi({
      'GET /api/auth/me': ME,
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: diaryDay(done ? [logged] : []) }),
      'GET /api/batch/slots': () => ({ status: 200, body: [done ? { ...s, status: 'logged', logged_entry_id: 99 } : s] }),
      'POST /api/batch/slots/5/log': (init) => {
        expect(headerOf(init, CSRF_HEADER)).toBe(CSRF_VALUE);
        done = true;
        return { status: 201, body: logged };
      },
    });
    const user = userEvent.setup();
    renderAt('/journal');
    const lunch = await screen.findByTestId('journal-meal-lunch');
    expect(within(lunch).getByRole('heading', { name: 'Dîner' })).toBeInTheDocument();
    const planned = await within(lunch).findByTestId('planned-slot');
    expect(planned).toHaveTextContent('Prévu');
    expect(planned).toHaveTextContent('Curry de lentilles corail');
    expect(planned).toHaveTextContent('420 g');
    expect(planned).toHaveTextContent(`${n0(504)} kcal`);
    expect(within(screen.getByTestId('journal-meal-dinner')).getByRole('heading', { name: 'Souper' })).toBeInTheDocument();
    expect(screen.getByTestId('journal-day-kcal')).toHaveTextContent(/^0/);
    expect(screen.getByTestId('batch-entry')).toHaveAttribute('href', '/nutrition/batch');

    await user.click(within(planned).getByTestId('planned-log'));
    expect(await screen.findByText('« Curry de lentilles corail » ajouté au dîner.')).toBeInTheDocument();
    await waitFor(() => expect(within(lunch).queryByTestId('planned-slot')).toBeNull());
    expect(await within(lunch).findByTestId('journal-entry')).toHaveTextContent('Curry de lentilles corail');
    expect(screen.getByTestId('journal-day-kcal')).toHaveTextContent(new RegExp(`^${n0(504)}`));
  });

  it('« Ignorer » retire le créneau ; titre récupéré dans la bibliothèque si absent', async () => {
    let skipped = false;
    const s = slot({ id: 6, date: DATE, meal: 'dinner' });
    mockApi({
      'GET /api/auth/me': ME,
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: diaryDay([]) }),
      'GET /api/batch/slots': () => ({ status: 200, body: [skipped ? { ...s, status: 'skipped' } : s] }),
      'GET /api/batch/library': () => ({ status: 200, body: [recipe()] }),
      'POST /api/batch/slots/6/skip': () => {
        skipped = true;
        return { status: 200, body: { ...s, status: 'skipped' } };
      },
    });
    const user = userEvent.setup();
    renderAt('/journal');
    const dinner = await screen.findByTestId('journal-meal-dinner');
    const planned = await within(dinner).findByTestId('planned-slot');
    await waitFor(() => expect(planned).toHaveTextContent('Curry de lentilles corail'));
    await user.click(within(planned).getByTestId('planned-skip'));
    await waitFor(() => expect(within(dinner).queryByTestId('planned-slot')).toBeNull());
    expect(skipped).toBe(true);
  });

  it('tableau de bord : « Prévu aujourd’hui »', async () => {
    const s = { ...slot({ id: 5, date: DATE, meal: 'dinner' }), recipe_title: 'Gratin de courge' };
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/dashboard': () => ({
        status: 200,
        body: {
          date: DATE,
          targets: TARGETS,
          totals: { ...M(0, 0), micros: {}, water_ml: 0 },
          latest_weight: null,
          weight_trend_7d_kg: null,
          active_workout: null,
          next_program_day: null,
          workouts_this_week: 0,
        },
      }),
      'GET /api/batch/slots': () => ({ status: 200, body: [s] }),
    });
    renderAt('/');
    const card = await screen.findByTestId('dash-planned');
    expect(card).toHaveTextContent('Prévu aujourd’hui');
    expect(within(card).getByTestId('planned-slot')).toHaveTextContent('Souper');
    expect(within(card).getByTestId('planned-slot')).toHaveTextContent('Gratin de courge');
  });

  it('pas de créneaux (ou erreur) : rien d’affiché', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      [`GET /api/diary/${DATE}`]: () => ({ status: 200, body: diaryDay([]) }),
      'GET /api/batch/slots': () => ({ status: 500, body: { error: { code: 'INTERNAL', message: 'Erreur.' } } }),
    });
    renderAt('/journal');
    await screen.findByTestId('journal-meal-lunch');
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('planned-slot')).toBeNull();
  });
});

describe('Batch cooking — accueil', () => {
  it('liste les plans et mène au formulaire', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/plans': () => ({ status: 200, body: [summary(), summary({ id: 8, status: 'fetching', progress: 40, recipe_titles: [] })] }),
    });
    renderAt('/nutrition/batch');
    const rows = await screen.findAllByTestId('batch-plan-row');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('Prêt');
    expect(rows[0]).toHaveTextContent('Dîner, Souper');
    expect(rows[0]).toHaveTextContent('Curry de lentilles corail · Gratin de courge');
    expect(rows[1]).toHaveTextContent('Lecture des recettes');
    expect(screen.getByTestId('batch-new')).toHaveAttribute('href', '/nutrition/batch/nouveau');
    expect(screen.getByTestId('batch-library-link')).toHaveAttribute('href', '/nutrition/batch/bibliotheque');
  });
});

describe('importErrorMessage (messages du serveur réel)', () => {
  it('liste des sites du serveur non dupliquée ; IP non publique sans liste ajoutée ; 422 du serveur conservé', async () => {
    const { ApiErrorClass } = await import('../../api/client');
    const { importErrorMessage } = await import('./LibraryPage');
    const server400 = 'Ce site n’est pas autorisé. Sites acceptés : fooby.ch, bettybossi.ch, swissmilk.ch, marmiton.org, cuisineaz.com, ricardocuisine.com, 750g.com.';
    expect(importErrorMessage(new ApiErrorClass('VALIDATION', server400, 400))).toBe(server400);
    const ip = 'Adresse refusée : le site pointe vers une adresse réseau non publique. (www.marmiton.org)';
    expect(importErrorMessage(new ApiErrorClass('VALIDATION', ip, 400))).toBe(ip);
    expect(importErrorMessage(new ApiErrorClass('VALIDATION', 'Aucune recette structurée trouvée sur cette page.', 422))).toBe(
      'Aucune recette structurée trouvée sur cette page.',
    );
  });
});
