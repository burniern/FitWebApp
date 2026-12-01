import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Reminder, ReminderInput } from '@shared/types';
import { App, createQueryClient } from '../App';
import { __resetResyncForTests } from '../lib/push';
import { bodyOf, mockApi, type Handler } from '../test/mockApi';
import { FAKE_ENDPOINT, installFakePush, uninstallFakePush } from '../test/pushEnv';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';
const ME: Handler = () => ({ status: 200, body: { authenticated: true, onboarded: true } });

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const REMINDERS: Reminder[] = [
  { id: 1, kind: 'meal', label: 'Déjeuner', time: '12:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: true },
  { id: 2, kind: 'water', label: 'Boire', time: '10:00', days: [1, 2, 3, 4, 5], enabled: false },
  { id: 3, kind: 'workout', label: 'Séance', time: '18:30', days: [1, 3, 5], enabled: true },
];

/** Rappels en mémoire (GET/POST/PUT) partagés par les tests. */
function reminderRoutes(initial: Reminder[] = REMINDERS) {
  let list = initial.map((r) => ({ ...r }));
  const puts: Array<{ id: number; body: ReminderInput }> = [];
  const posts: ReminderInput[] = [];
  const routes: Record<string, Handler> = {
    'GET /api/auth/me': ME,
    'GET /api/reminders': () => ({ status: 200, body: list }),
    'POST /api/reminders': (init) => {
      const body = bodyOf<ReminderInput>(init);
      posts.push(body);
      const created = { id: 100 + posts.length, ...body };
      list = [...list, created];
      return { status: 201, body: created };
    },
  };
  for (const r of initial) {
    routes[`PUT /api/reminders/${r.id}`] = (init) => {
      const body = bodyOf<ReminderInput>(init);
      puts.push({ id: r.id, body });
      list = list.map((x) => (x.id === r.id ? { id: r.id, ...body } : x));
      return { status: 200, body: { id: r.id, ...body } };
    };
    routes[`DELETE /api/reminders/${r.id}`] = () => {
      list = list.filter((x) => x.id !== r.id);
      return { status: 204 };
    };
  }
  return { routes, puts, posts };
}

beforeEach(() => __resetResyncForTests());
afterEach(() => {
  uninstallFakePush();
  vi.unstubAllGlobals();
});

describe('Profil › Notifications : état de l’appareil', () => {
  it('iPhone dans Safari (non installé) : explications d’installation, pas de bouton d’activation', async () => {
    installFakePush({ ios: true, standalone: false });
    mockApi(reminderRoutes().routes);
    renderAt('/profil/notifications');
    const status = await screen.findByTestId('notif-status');
    expect(status).toHaveAttribute('data-status', 'ios-not-installed');
    expect(screen.getByText(/installez d’abord l’application/)).toBeInTheDocument();
    expect(screen.getByText('Sur l’écran d’accueil')).toBeInTheDocument();
    expect(screen.getByText(/iOS 16\.4/)).toBeInTheDocument();
    expect(screen.queryByTestId('notif-enable')).not.toBeInTheDocument();
    expect(screen.getByTestId('reminders-warning')).toBeInTheDocument();
  });

  it('refusé : indique comment réactiver dans les Réglages', async () => {
    installFakePush({ ios: true, standalone: true, permission: 'denied' });
    mockApi(reminderRoutes().routes);
    renderAt('/profil/notifications');
    expect(await screen.findByTestId('notif-status')).toHaveAttribute('data-status', 'denied');
    expect(screen.getByText('Réglages › Notifications › FitWebApp')).toBeInTheDocument();
    expect(screen.queryByTestId('notif-enable')).not.toBeInTheDocument();
  });

  it('abonné : boutons Désactiver et Test, pas de bandeau d’avertissement', async () => {
    installFakePush({ ios: true, standalone: true, permission: 'granted', subscribed: true });
    const api = reminderRoutes();
    const fetchMock = mockApi({
      ...api.routes,
      'POST /api/push/subscribe': () => ({ status: 201, body: { ok: true } }),
      'POST /api/push/test': () => ({ status: 200, body: { sent: 1, failed: 0 } }),
    });
    renderAt('/profil/notifications');
    expect(await screen.findByTestId('notif-status')).toHaveAttribute('data-status', 'subscribed');
    expect(screen.getByTestId('notif-disable')).toBeInTheDocument();
    expect(screen.queryByTestId('reminders-warning')).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId('notif-test'));
    expect(await screen.findByText('Notification de test envoyée.')).toBeInTheDocument();
    // Réenregistrement de l'abonnement au démarrage.
    expect(fetchMock.mock.calls.some(([u, i]) => String(u) === '/api/push/subscribe' && i?.method === 'POST')).toBe(true);
  });

  it('activation : permission, clé VAPID, abonnement puis état « activées »', async () => {
    const env = installFakePush({ permission: 'default' });
    const api = reminderRoutes();
    let subscribed: unknown = null;
    mockApi({
      ...api.routes,
      'GET /api/push/vapid-key': () => ({ status: 200, body: { publicKey: VAPID } }),
      'POST /api/push/subscribe': (init) => {
        subscribed = bodyOf(init);
        return { status: 201, body: { ok: true } };
      },
      'POST /api/push/unsubscribe': () => ({ status: 204 }),
    });
    renderAt('/profil/notifications');
    expect(await screen.findByTestId('notif-status')).toHaveAttribute('data-status', 'default');

    await userEvent.click(screen.getByTestId('notif-enable'));
    await waitFor(() => expect(screen.getByTestId('notif-status')).toHaveAttribute('data-status', 'subscribed'));
    expect(env.requestPermission).toHaveBeenCalledTimes(1);
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(subscribed).toMatchObject({ endpoint: FAKE_ENDPOINT });

    await userEvent.click(screen.getByTestId('notif-disable'));
    await waitFor(() => expect(screen.getByTestId('notif-status')).toHaveAttribute('data-status', 'not-subscribed'));
  });
});

describe('Profil › Notifications : geste utilisateur (iOS)', () => {
  it('requestPermission est appelé de façon synchrone dans le gestionnaire du clic', async () => {
    const env = installFakePush({ ios: true, standalone: true, permission: 'default' });
    mockApi({
      ...reminderRoutes().routes,
      'GET /api/push/vapid-key': () => ({ status: 200, body: { publicKey: VAPID } }),
      'POST /api/push/subscribe': () => ({ status: 201, body: { ok: true } }),
    });
    renderAt('/profil/notifications');
    const btn = await screen.findByTestId('notif-enable');
    fireEvent.click(btn);
    // Aucune attente : la demande doit déjà être partie (sinon iOS l'ignore hors geste utilisateur).
    expect(env.requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('notif-status')).toHaveAttribute('data-status', 'subscribed'));
  });

  it('interrupteurs : noms accessibles distincts pour deux rappels de même libellé', async () => {
    mockApi(
      reminderRoutes([
        { id: 1, kind: 'water', label: 'Eau', time: '10:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: false },
        { id: 2, kind: 'water', label: 'Eau', time: '15:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: false },
      ]).routes,
    );
    renderAt('/profil/notifications');
    expect(await screen.findByRole('switch', { name: 'Rappel Eau de 10 h 00' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Rappel Eau de 15 h 00' })).toBeInTheDocument();
  });
});

describe('Profil › Notifications : rappels', () => {
  it('liste groupée avec heures et jours lisibles', async () => {
    installFakePush({ permission: 'granted', subscribed: true });
    mockApi({ ...reminderRoutes().routes, 'POST /api/push/subscribe': () => ({ status: 201, body: { ok: true } }) });
    renderAt('/profil/notifications');
    const items = await screen.findAllByTestId('reminder-item');
    expect(items).toHaveLength(3);
    expect(within(items[0]!).getByText('Déjeuner')).toBeInTheDocument();
    expect(within(items[0]!).getByText('Tous les jours')).toBeInTheDocument();
    expect(within(items[1]!).getByText('En semaine')).toBeInTheDocument();
    expect(within(items[2]!).getByText('Lun, Mer, Ven')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Repas' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Séances' })).toBeInTheDocument();
  });

  it('bascule d’un rappel : PUT immédiat avec le rappel complet (optimiste)', async () => {
    const api = reminderRoutes();
    mockApi(api.routes);
    renderAt('/profil/notifications');
    const items = await screen.findAllByTestId('reminder-item');
    const toggle = within(items[1]!).getByTestId('reminder-toggle');
    expect(toggle).toHaveAttribute('role', 'switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(api.puts).toHaveLength(1));
    expect(api.puts[0]).toEqual({
      id: 2,
      body: { kind: 'water', label: 'Boire', time: '10:00', days: [1, 2, 3, 4, 5], enabled: true },
    });
  });

  it('bascule en échec : retour à l’état précédent et message', async () => {
    const api = reminderRoutes();
    mockApi({
      ...api.routes,
      'PUT /api/reminders/1': () => ({ status: 500, body: { error: { code: 'INTERNAL', message: 'Erreur interne.' } } }),
    });
    renderAt('/profil/notifications');
    const items = await screen.findAllByTestId('reminder-item');
    const toggle = within(items[0]!).getByTestId('reminder-toggle');
    await userEvent.click(toggle);
    expect(await screen.findByText('Erreur interne.')).toBeInTheDocument();
    await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'));
  });

  it('création d’un rappel : libellé, heure, jours, type', async () => {
    const api = reminderRoutes([]);
    mockApi(api.routes);
    renderAt('/profil/notifications');
    expect(await screen.findByText('Aucun rappel')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('reminder-add'));
    const dialog = await screen.findByRole('dialog');
    // Validation : libellé requis.
    await userEvent.click(within(dialog).getByTestId('reminder-save'));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Libellé obligatoire.');

    await userEvent.click(within(dialog).getByTestId('reminder-kind-water'));
    await userEvent.type(within(dialog).getByTestId('reminder-label'), 'Boire un verre');
    const time = within(dialog).getByTestId('reminder-time');
    await userEvent.clear(time);
    await userEvent.type(time, '09:15');
    // Tous les jours par défaut : on retire samedi et dimanche.
    await userEvent.click(within(dialog).getByTestId('reminder-day-6'));
    await userEvent.click(within(dialog).getByTestId('reminder-day-7'));
    expect(within(dialog).getByTestId('reminder-day-6')).toHaveAttribute('aria-pressed', 'false');
    expect(within(dialog).getByText(/En semaine/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByTestId('reminder-save'));

    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0]).toEqual({ kind: 'water', label: 'Boire un verre', time: '09:15', days: [1, 2, 3, 4, 5], enabled: true });
    const item = await screen.findByTestId('reminder-item');
    expect(within(item).getByText('Boire un verre')).toBeInTheDocument();
    expect(within(item).getByText('9 h 15')).toBeInTheDocument();
  });

  it('modification puis suppression d’un rappel', async () => {
    const api = reminderRoutes();
    let deleted = false;
    mockApi({
      ...api.routes,
      'DELETE /api/reminders/3': (init, url) => {
        deleted = true;
        return api.routes['DELETE /api/reminders/3']!(init, url);
      },
    });
    renderAt('/profil/notifications');
    const items = await screen.findAllByTestId('reminder-item');
    await userEvent.click(within(items[2]!).getByRole('button', { name: /Modifier le rappel Séance/ }));
    let dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByTestId('reminder-label')).toHaveValue('Séance');
    expect(within(dialog).getByTestId('reminder-day-2')).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(within(dialog).getByTestId('reminder-delete'));
    dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByTestId('confirm-delete'));
    await waitFor(() => expect(deleted).toBe(true));
    await waitFor(() => expect(screen.getAllByTestId('reminder-item')).toHaveLength(2));
  });
});

it('Profil : lien vers les notifications avec l’état actuel', async () => {
  installFakePush({ ios: true, standalone: false });
  mockApi({
    'GET /api/auth/me': ME,
    'GET /api/profile': () => ({ status: 200, body: { profile: null } }),
    'GET /api/health': () => ({ status: 200, body: { ok: true, version: 'test', aiEnabled: false } }),
  });
  renderAt('/profil');
  const link = await screen.findByTestId('profile-notifications');
  expect(link).toHaveAttribute('href', '/profil/notifications');
  await waitFor(() => expect(link).toHaveTextContent('Installer l’app d’abord'));
});
