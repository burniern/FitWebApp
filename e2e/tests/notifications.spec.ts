import { expect, test } from '@playwright/test';
import type { Reminder } from '../../shared/types';
import { CSRF_HEADERS, login } from './helpers';

/**
 * Phase 5 : notifications Web Push et rappels.
 * Aucun envoi réel vers un service push : aucun abonnement valide n'est enregistré
 * (le planificateur n'a donc personne à contacter), l'abonnement testé est refusé (SSRF).
 * Format iPhone 14 dans Chromium : l'app est vue comme « non installée » (onglet Safari).
 */
test.describe.configure({ mode: 'serial' });

const DEFAULTS = [
  ['08:00', 'Petit-déjeuner'],
  ['10:00', 'Eau'],
  ['12:30', 'Déjeuner'],
  ['15:00', 'Eau'],
  ['18:00', 'Séance d’entraînement'],
  ['19:30', 'Dîner'],
] as const;

test.describe('Notifications', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('Profil › Notifications : état « non installée » et 6 rappels par défaut désactivés', async ({ page }) => {
    const api = await page.request.get('/api/reminders');
    expect(api.status()).toBe(200);
    const list = (await api.json()) as Reminder[];
    expect(list.map((r) => [r.time, r.label])).toEqual(DEFAULTS);
    expect(list.every((r) => !r.enabled)).toBe(true);

    await page.goto('/profil');
    const link = page.getByTestId('profile-notifications');
    await expect(link).toContainText('Notifications et rappels');
    await expect(link).toContainText('Installer l’app d’abord');
    await link.click();
    await expect(page).toHaveURL(/\/profil\/notifications$/);
    await expect(page.getByRole('heading', { name: 'Notifications', level: 1 })).toBeVisible();

    await expect(page.getByTestId('notif-status')).toHaveAttribute('data-status', 'ios-not-installed');
    await expect(page.getByText('Sur l’écran d’accueil')).toBeVisible();
    await expect(page.getByTestId('notif-enable')).toHaveCount(0);
    await expect(page.getByTestId('reminders-warning')).toBeVisible();

    const items = page.getByTestId('reminder-item');
    await expect(items).toHaveCount(6);
    const toggles = page.getByTestId('reminder-toggle');
    for (let i = 0; i < 6; i++) await expect(toggles.nth(i)).toHaveAttribute('aria-checked', 'false');
    for (const heading of ['Repas', 'Eau', 'Séances']) {
      await expect(page.getByRole('heading', { name: heading, level: 3 })).toBeVisible();
    }
    await expect(page.getByRole('switch', { name: 'Rappel Eau de 15 h 00' })).toBeVisible();

    // Cibles tactiles ≥ 48 px.
    const box = await toggles.first().boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(48);
    expect(box!.width).toBeGreaterThanOrEqual(48);
  });

  test('activer un rappel : persistant après rechargement', async ({ page }) => {
    await page.goto('/profil/notifications');
    const sw = page.getByRole('switch', { name: 'Rappel Déjeuner de 12 h 30' });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    const put = page.waitForResponse((r) => /\/api\/reminders\/\d+$/.test(r.url()) && r.request().method() === 'PUT');
    await sw.click();
    expect((await put).status()).toBe(200);
    await expect(sw).toHaveAttribute('aria-checked', 'true');

    await page.reload();
    await expect(page.getByRole('switch', { name: 'Rappel Déjeuner de 12 h 30' })).toHaveAttribute('aria-checked', 'true');
    const list = (await (await page.request.get('/api/reminders')).json()) as Reminder[];
    expect(list.find((r) => r.label === 'Déjeuner')?.enabled).toBe(true);

    // Remise à l'état initial.
    await page.getByRole('switch', { name: 'Rappel Déjeuner de 12 h 30' }).click();
    await expect(page.getByRole('switch', { name: 'Rappel Déjeuner de 12 h 30' })).toHaveAttribute('aria-checked', 'false');
  });

  test('créer un rappel personnalisé (heure, jours) puis le supprimer', async ({ page }) => {
    await page.goto('/profil/notifications');
    await expect(page.getByTestId('reminder-item')).toHaveCount(6);
    await page.getByTestId('reminder-add').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Nouveau rappel' })).toBeVisible();

    await dialog.getByTestId('reminder-kind-custom').click();
    await dialog.getByTestId('reminder-label').fill('Pesée');
    await dialog.getByTestId('reminder-time').fill('07:15');
    // Lundi et jeudi seulement.
    for (const d of [2, 3, 5, 6, 7]) await dialog.getByTestId(`reminder-day-${d}`).click();
    await expect(dialog.getByTestId('reminder-day-1')).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByTestId('reminder-day-2')).toHaveAttribute('aria-pressed', 'false');
    await expect(dialog).toContainText('Jours · Lun, Jeu');

    const post = page.waitForResponse((r) => r.url().endsWith('/api/reminders') && r.request().method() === 'POST');
    await dialog.getByTestId('reminder-save').click();
    const created = (await (await post).json()) as Reminder;
    expect(created).toMatchObject({ kind: 'custom', label: 'Pesée', time: '07:15', days: [1, 4], enabled: true });

    await expect(page.getByText('Rappel ajouté.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Personnalisés', level: 3 })).toBeVisible();
    const item = page.getByTestId('reminder-item').filter({ hasText: 'Pesée' });
    await expect(item).toContainText('7 h 15');
    await expect(item).toContainText('Lun, Jeu');
    await expect(page.getByTestId('reminder-item')).toHaveCount(7);

    // Persistant après rechargement.
    await page.reload();
    await expect(page.getByTestId('reminder-item').filter({ hasText: 'Pesée' })).toBeVisible();

    // Suppression avec confirmation.
    await page.getByRole('button', { name: 'Modifier le rappel Pesée de 7 h 15' }).click();
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Modifier le rappel' })).toBeVisible();
    await page.getByTestId('reminder-delete').click();
    await expect(page.getByText('Supprimer ce rappel ?')).toBeVisible();
    await page.getByTestId('confirm-delete').click();
    await expect(page.getByText('Rappel supprimé.')).toBeVisible();
    await expect(page.getByTestId('reminder-item')).toHaveCount(6);
    const list = (await (await page.request.get('/api/reminders')).json()) as Reminder[];
    expect(list.some((r) => r.id === created.id)).toBe(false);
  });

  test('API push : clé VAPID, abonnement refusé hors services push connus, minuteur de repos', async ({ page }) => {
    const key = await page.request.get('/api/push/vapid-key');
    expect(key.status()).toBe(200);
    const { publicKey } = (await key.json()) as { publicKey: string };
    expect(publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);

    const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
    for (const endpoint of ['https://evil.example.com/push', 'http://127.0.0.1:3000/api/health', 'https://web.push.apple.com:8443/x']) {
      const res = await page.request.post('/api/push/subscribe', { headers: CSRF_HEADERS, data: { endpoint, keys } });
      expect(res.status(), endpoint).toBe(400);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('VALIDATION');
    }

    // Sans abonnement : test refusé avec un message français.
    const test503 = await page.request.post('/api/push/test', { headers: CSRF_HEADERS });
    expect(test503.status()).toBe(503);
    expect(((await test503.json()) as { error: { message: string } }).error.message).toBe('Aucun appareil abonné aux notifications');

    // Minuteur de repos : programmation puis annulation.
    const before = Date.now();
    const timer = await page.request.post('/api/push/rest-timer', { headers: CSRF_HEADERS, data: { seconds: 90, exercise_name: 'Squat à la barre' } });
    expect(timer.status()).toBe(200);
    const { fire_at } = (await timer.json()) as { fire_at: string };
    const delta = Date.parse(fire_at) - before;
    expect(delta).toBeGreaterThan(85_000);
    expect(delta).toBeLessThan(95_000);
    expect((await page.request.post('/api/push/rest-timer', { headers: CSRF_HEADERS, data: { seconds: 5 } })).status()).toBe(400);
    expect((await page.request.delete('/api/push/rest-timer', { headers: CSRF_HEADERS })).status()).toBe(204);
  });

  test('sans session : routes push et rappels → 401', async ({ playwright, baseURL }) => {
    const anon = await playwright.request.newContext({ baseURL });
    expect((await anon.get('/api/push/vapid-key')).status()).toBe(401);
    expect((await anon.get('/api/reminders')).status()).toBe(401);
    expect((await anon.post('/api/push/rest-timer', { headers: CSRF_HEADERS, data: { seconds: 60 } })).status()).toBe(401);
    await anon.dispose();
  });
});
