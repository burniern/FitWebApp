import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App, createQueryClient } from './App';

vi.mock('./lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

type Handler = (init: RequestInit | undefined) => { status: number; body?: unknown };

function json(status: number, body?: unknown): Response {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const UNAUTH = { error: { code: 'UNAUTHORIZED', message: 'Non authentifié.' } };

function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input)}`;
    const handler = routes[key];
    if (!handler) return json(404, { error: { code: 'NOT_FOUND', message: 'Introuvable.' } });
    const r = handler(init);
    return json(r.status, r.body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

describe('App', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('redirige vers /connexion sans session, puis se connecte (nom d’utilisateur + mot de passe)', async () => {
    let loggedIn = false;
    const me = { authenticated: true, onboarded: true, needs_2fa_setup: false, user: { id: 1, username: 'lea' } };
    mockApi({
      'GET /api/auth/me': () => (loggedIn ? { status: 200, body: me } : { status: 401, body: UNAUTH }),
      'POST /api/auth/login': (init) => {
        const { username, password } = JSON.parse(String(init?.body)) as { username: string; password: string };
        if (username !== 'lea' || password !== 'secret-tres-long') {
          return { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Identifiants incorrects.' } } };
        }
        loggedIn = true;
        return { status: 200, body: { status: 'ok', me } };
      },
    });
    renderAt('/journal');
    // jsdom : pas de WebAuthn → formulaire mot de passe directement.
    const field = await screen.findByTestId('login-password');
    expect(window.location.pathname).toBe('/connexion');
    expect(field).toHaveAttribute('autocomplete', 'current-password');
    expect(screen.getByTestId('login-username')).toHaveAttribute('autocomplete', 'username webauthn');

    await userEvent.type(screen.getByTestId('login-username'), 'lea');
    await userEvent.type(field, 'faux');
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Identifiants incorrects.')).toBeInTheDocument();

    await userEvent.clear(field);
    await userEvent.type(field, 'secret-tres-long');
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Journal' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/journal');
  });

  it('affiche les 5 onglets et navigue', async () => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: true } }) });
    renderAt('/');
    expect(await screen.findByRole('heading', { level: 1, name: "Aujourd'hui" })).toBeInTheDocument();
    for (const id of ['nav-today', 'nav-journal', 'nav-training', 'nav-progress', 'nav-profile']) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    await userEvent.click(screen.getByTestId('nav-training'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Entraînement' })).toBeInTheDocument();
    expect(screen.getByTestId('nav-training')).toHaveAttribute('aria-current', 'page');
  });

  it('redirige vers /bienvenue si le profil n’est pas configuré', async () => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: { authenticated: true, onboarded: false } }) });
    renderAt('/progres');
    expect(await screen.findByRole('heading', { level: 1, name: 'Faisons connaissance' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/bienvenue');
  });

  it('se déconnecte depuis le profil', async () => {
    let loggedIn = true;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (loggedIn ? { status: 200, body: { authenticated: true, onboarded: true } } : { status: 401, body: UNAUTH }),
      'GET /api/health': () => ({
        status: 200,
        body: { ok: true, version: '1.2.3', aiEnabled: false, exerciseImages: { total: 0, downloaded: 0, status: 'idle' } },
      }),
      'POST /api/auth/logout': () => {
        loggedIn = false;
        return { status: 204 };
      },
    });
    renderAt('/profil');
    await userEvent.click(await screen.findByTestId('logout'));
    expect(await screen.findByTestId('login-password')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/connexion');
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/logout', expect.objectContaining({ method: 'POST' }));
  });

  it('un 401 sur une route protégée renvoie vers /connexion', async () => {
    let meCalls = 0;
    mockApi({
      'GET /api/auth/me': () => (meCalls++ === 0 ? { status: 200, body: { authenticated: true, onboarded: true } } : { status: 401, body: UNAUTH }),
      'GET /api/health': () => ({ status: 401, body: UNAUTH }),
    });
    renderAt('/profil');
    // useHealth (route protégée côté serveur dans ce scénario) reçoit 401 → redirection.
    await waitFor(() => expect(window.location.pathname).toBe('/connexion'));
    expect(await screen.findByTestId('login-password')).toBeInTheDocument();
  });

  it('hors ligne sans session connue : la page Profil reste affichée, sans boucle de requêtes /api/auth/me', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/profil');
    expect(await screen.findByRole('heading', { level: 1, name: 'Profil' })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 300));
    const meCalls = () => fetchMock.mock.calls.filter((c) => String((c as unknown[])[0]) === '/api/auth/me').length;
    const before = meCalls();
    await new Promise((r) => setTimeout(r, 300));
    expect(meCalls()).toBe(before);
    expect(before).toBeLessThanOrEqual(3);
    expect(screen.getByRole('heading', { level: 1, name: 'Profil' })).toBeInTheDocument();
  });
});
