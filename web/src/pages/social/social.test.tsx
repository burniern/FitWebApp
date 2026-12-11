/**
 * Phase 22 « Social et accessibilité » (interface) : recherche d'un pseudo exact sans énumération, demandes d'ami,
 * partage avec un coach (révocation, vue coach disparue), saisie vocale analysée sans IA et confirmée,
 * liste de courses imprimable, visite guidée, barre basse compacte quand le texte est très agrandi.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Share, SharesOverview, ShoppingListItem } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { resetPreferenceQueueForTests } from '../../api/preferences';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';
import { meFixture, preferencesFixture } from '../../test/accountFixtures';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const PUBLIC_ID = 'AbCdEfGhIjKlMnOpQrStUv';

function renderAt(path: string, state?: unknown) {
  window.history.pushState(state === undefined ? {} : { usr: state, key: 'test', idx: 0 }, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const me = (prefs = {}): Handler => () => ({ status: 200, body: meFixture({ preferences: preferencesFixture(prefs) }) });
const ok = (body?: unknown, status = 200): Handler => () => ({ status, body });

beforeEach(() => {
  localStorage.clear();
  resetPreferenceQueueForTests();
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.style.fontSize = '';
});

describe('amis', () => {
  const friends = { friends: [], incoming: [], outgoing: [], blocked: [] };

  it('recherche d’un pseudo exact : « aucun compte trouvable » sinon une seule personne, puis demande', async () => {
    let found = false;
    const fetchMock = mockApi({
      'GET /api/auth/me': me(),
      'GET /api/social/profile': ok({ pseudo: 'Alicia', discoverable: true, show_workouts: true }),
      'GET /api/social/friends': ok(friends),
      'POST /api/social/search': () => ({
        status: 200,
        body: { result: found ? { public_id: PUBLIC_ID, pseudo: 'Bobby', relation: 'none' } : null },
      }),
      'POST /api/social/requests': ok({ friend: false }, 201),
    });
    const user = userEvent.setup();
    renderAt('/profil/amis');
    const input = await screen.findByTestId('friend-search-input');
    await user.type(input, 'bob');
    await user.click(screen.getByTestId('friend-search-submit'));
    expect(await screen.findByTestId('friend-search-none')).toHaveTextContent('Aucun compte trouvable avec ce pseudo.');
    found = true;
    await user.clear(input);
    await user.type(input, 'Bobby');
    await user.click(screen.getByTestId('friend-search-submit'));
    expect(await screen.findByTestId('friend-search-result')).toHaveTextContent('Bobby');
    await user.click(screen.getByTestId('friend-request-send'));
    await waitFor(() => expect(screen.getByTestId('friend-search-result')).toHaveTextContent('Demande envoyée'));
    const sent = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/social/requests' && i?.method === 'POST');
    expect(bodyOf(sent?.[1])).toEqual({ public_id: PUBLIC_ID });
  });

  it('sans pseudo : invite à en choisir un, et l’erreur du serveur s’affiche sous le champ', async () => {
    mockApi({
      'GET /api/auth/me': me(),
      'GET /api/social/profile': ok({ pseudo: null, discoverable: true, show_workouts: true }),
      'PUT /api/social/profile': () => ({
        status: 400,
        body: { error: { code: 'VALIDATION', message: 'Le pseudo doit être différent de votre identifiant et de votre e-mail.', key: 'pseudo_login' } },
      }),
    });
    const user = userEvent.setup();
    renderAt('/profil/amis');
    expect(await screen.findByText('Choisissez d’abord un pseudo pour trouver des amis.')).toBeInTheDocument();
    await user.type(screen.getByTestId('pseudo-input'), 'testeur');
    await user.click(screen.getByTestId('pseudo-save'));
    expect(await screen.findByText(/différent de votre nom d’utilisateur/)).toBeInTheDocument();
  });
});

describe('partage avec un coach', () => {
  const share = (over: Partial<Share> = {}): Share => ({
    id: 7,
    person: { public_id: PUBLIC_ID, pseudo: 'Coach_Max' },
    categories: ['weight', 'training'],
    status: 'active',
    expires_on: null,
    created_at: '2026-12-01T10:00:00Z',
    accepted_at: '2026-12-01T11:00:00Z',
    ended_at: null,
    last_viewed_at: null,
    ...over,
  });

  it('révocation confirmée, consultations visibles par le propriétaire', async () => {
    let overview: SharesOverview = { given: [share()], received: [] };
    const fetchMock = mockApi({
      'GET /api/auth/me': me(),
      'GET /api/social/friends': ok({ friends: [], incoming: [], outgoing: [], blocked: [] }),
      'GET /api/shares': () => ({ status: 200, body: overview }),
      'GET /api/shares/7/views': ok([{ at: '2026-12-02T09:00:00Z', category: 'weight' }]),
      'POST /api/shares/7/revoke': () => {
        overview = { given: [share({ status: 'revoked' })], received: [] };
        return { status: 200, body: overview.given[0] };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/partages');
    const row = await screen.findByTestId('share-given-Coach_Max');
    expect(row).toHaveTextContent('Poids et Entraînement');
    await user.click(within(row).getByTestId('share-views-toggle'));
    expect(await within(row).findByTestId('share-views')).toHaveTextContent('Poids');
    await user.click(within(row).getByTestId('share-revoke'));
    await user.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(screen.getByTestId('share-given-Coach_Max')).toHaveTextContent('Révoqué'));
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/shares/7/revoke' && i?.method === 'POST')).toBe(true);
  });

  it('vue coach : un partage révoqué ou expiré (404) affiche « plus disponible », sans aucune donnée', async () => {
    mockApi({ 'GET /api/auth/me': me() });
    renderAt('/partage/7');
    expect(await screen.findByText('Ce partage n’est plus disponible')).toBeInTheDocument();
    expect(screen.queryByTestId('shared-view')).not.toBeInTheDocument();
  });
});

describe('saisie vocale', () => {
  it('avertissement avant d’activer le micro ; le clavier fonctionne sans activation ; confirmation avant ajout', async () => {
    const fetchMock = mockApi({ 'GET /api/auth/me': me({ voice_input: false }), 'PUT /api/account/preferences': ok(preferencesFixture({ voice_input: true })) });
    const user = userEvent.setup();
    renderAt('/saisie-vocale');
    expect(await screen.findByText(/envoyé à Apple \(Safari\) ou à Google \(Chrome\)/)).toBeInTheDocument();
    expect(screen.queryByTestId('voice-mic')).not.toBeInTheDocument();
    await user.type(screen.getByTestId('voice-text'), '150 grammes de riz au souper');
    await user.click(screen.getByTestId('voice-analyse'));
    const card = await screen.findByTestId('voice-result-food');
    expect(within(card).getByTestId('voice-food-query')).toHaveTextContent('riz');
    expect(within(card).getByTestId('voice-food-quantity')).toHaveTextContent('150 g');
    expect(within(card).getByTestId('voice-food-meal')).toHaveTextContent('Souper'); // libellé suisse du repas du soir
    // Rien n'a été ajouté au journal : la confirmation ouvre la recherche préremplie.
    expect(fetchMock.mock.calls.some(([u, i]) => String(u).startsWith('/api/diary') && i?.method === 'POST')).toBe(false);
    await user.click(within(card).getByTestId('voice-confirm'));
    await waitFor(() => expect(window.location.pathname).toBe('/journal/ajouter'));
    expect(new URLSearchParams(window.location.search).get('q')).toBe('riz');
    expect(new URLSearchParams(window.location.search).get('quantite')).toBe('150');
    expect(new URLSearchParams(window.location.search).get('repas')).toBe('dinner');
  });

  it('exercice dicté : séries et répétitions comprises, puis recherche de l’exercice', async () => {
    mockApi({ 'GET /api/auth/me': me({ voice_input: true }) });
    const user = userEvent.setup();
    renderAt('/saisie-vocale');
    expect(await screen.findByTestId('voice-unsupported')).toBeInTheDocument(); // jsdom : pas de reconnaissance vocale
    await user.type(screen.getByTestId('voice-text'), 'trois séries de dix pompes');
    await user.click(screen.getByTestId('voice-analyse'));
    const card = await screen.findByTestId('voice-result-exercise');
    expect(within(card).getByTestId('voice-exercise-sets')).toHaveTextContent('3 × 10 répétitions');
    expect(within(card).getByTestId('voice-exercise-query')).toHaveTextContent('pompes');
  });
});

describe('liste de courses', () => {
  it('articles en grands caractères, coche, impression', async () => {
    const items: ShoppingListItem[] = [
      { id: 1, label: 'Riz', quantity: 1.2, unit: 'kg', checked: false, position: 0 },
      { id: 2, label: 'Pommes', quantity: 6, unit: 'piece', checked: false, position: 1 },
    ];
    const fetchMock = mockApi({
      'GET /api/auth/me': me(),
      'GET /api/shopping/items': ok(items),
      'PATCH /api/shopping/items/1': ok({ ...items[0], checked: true }),
      'GET /api/recipes': ok([]),
      'GET /api/batch/plans': ok([]),
    });
    const print = vi.fn();
    vi.stubGlobal('print', print);
    const user = userEvent.setup();
    renderAt('/profil/courses');
    expect(await screen.findByTestId('shopping-item-Riz')).toHaveTextContent('1,2 kg');
    expect(screen.getByTestId('shopping-item-Pommes')).toHaveTextContent('6 pièces');
    await user.click(within(screen.getByTestId('shopping-item-Riz')).getByRole('checkbox'));
    await waitFor(() => expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/shopping/items/1' && i?.method === 'PATCH')).toBe(true));
    await user.click(screen.getByTestId('shopping-print'));
    expect(print).toHaveBeenCalled();
  });
});

describe('visite guidée et barre basse', () => {
  it('après l’accueil : visite passable, mémorisée (tour_done)', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': me({ tour_done: false }),
      'GET /api/shopping/items': ok([]),
      'GET /api/recipes': ok([]),
      'GET /api/batch/plans': ok([]),
      'PUT /api/account/preferences': ok(preferencesFixture({ tour_done: true })),
    });
    const user = userEvent.setup();
    renderAt('/profil/courses', { tour: true });
    const dialog = await screen.findByTestId('guided-tour');
    expect(dialog).toHaveTextContent('Aujourd’hui');
    await user.click(screen.getByTestId('tour-next'));
    expect(screen.getByTestId('guided-tour')).toHaveTextContent('Journal');
    await user.click(screen.getByTestId('tour-skip'));
    await waitFor(() => expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument());
    const put = fetchMock.mock.calls.find(([u, i]) => String(u) === '/api/account/preferences' && i?.method === 'PUT');
    expect(bodyOf(put?.[1])).toEqual({ tour_done: true });
  });

  it('déjà vue : ne s’ouvre pas toute seule, mais se relance depuis le Profil', async () => {
    mockApi({ 'GET /api/auth/me': me({ tour_done: true }), 'GET /api/shopping/items': ok([]), 'GET /api/recipes': ok([]), 'GET /api/batch/plans': ok([]) });
    renderAt('/profil/courses', { tour: true });
    await screen.findByTestId('shopping-page');
    expect(screen.queryByTestId('guided-tour')).not.toBeInTheDocument();
    renderAt('/profil/courses', { tour: 'relaunch' });
    expect(await screen.findByTestId('guided-tour')).toBeInTheDocument();
  });

  it('texte du système à 200 % : barre basse en icônes seules, libellés toujours accessibles', async () => {
    document.documentElement.style.fontSize = '32px';
    mockApi({ 'GET /api/auth/me': me(), 'GET /api/shopping/items': ok([]), 'GET /api/recipes': ok([]), 'GET /api/batch/plans': ok([]) });
    renderAt('/profil/courses');
    const nav = await screen.findByTestId('bottom-nav');
    await waitFor(() => expect(nav).toHaveAttribute('data-compact', 'true'));
    expect(within(nav).getByRole('link', { name: 'Journal' })).toBeInTheDocument();
  });
});
