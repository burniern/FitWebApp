import { expect, test, type Page } from '@playwright/test';
import type { CardioSession } from '../../shared/types';
import { CSRF_HEADERS, login } from './helpers';

/**
 * Phase 18 (relecture) : chronomètre du cardio (survit au rechargement, saisie préremplie à la fin) et file hors
 * ligne (séance enregistrée sur l'appareil sans réseau, synchronisée au retour du réseau). Compte dédié (« p18c »).
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(90_000);

const ACCOUNT = 'p18c';

async function serverSessions(page: Page): Promise<CardioSession[]> {
  const res = await page.request.get('/api/cardio');
  expect(res.status()).toBe(200);
  return (await res.json()) as CardioSession[];
}

test.describe('Cardio : chronomètre et hors ligne', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, { account: ACCOUNT });
    const res = await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { unit_system: 'metric', comfort: false } });
    expect(res.status(), await res.text()).toBeLessThan(300);
  });

  test('chronomètre : démarrer, pause, rechargement, terminer → saisie préremplie et enregistrée', async ({ page }) => {
    const before = (await serverSessions(page)).length;
    await page.goto('/entrainement/cardio');
    await page.getByTestId('stopwatch-activity-walk').click();
    await page.getByTestId('stopwatch-start').click();
    await expect(page.getByTestId('stopwatch-time')).toBeVisible();
    await expect(page.getByTestId('stopwatch-time')).not.toHaveText('0:00', { timeout: 5_000 });
    await page.getByTestId('stopwatch-pause').click();
    const frozen = await page.getByTestId('stopwatch-time').textContent();

    // Le chronomètre (localStorage) survit au rechargement, toujours en pause.
    await page.reload();
    await expect(page.getByTestId('stopwatch-resume')).toBeVisible();
    await expect(page.getByTestId('stopwatch-time')).toHaveText(frozen ?? '');

    await page.getByTestId('stopwatch-finish').click();
    await expect(page).toHaveURL(/\/entrainement\/cardio\/nouveau\?chrono=1$/);
    await expect(page.getByTestId('cardio-activity-walk')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('cardio-duration-s')).not.toHaveValue('');
    await page.getByTestId('cardio-save').click();
    await expect(page).toHaveURL(/\/entrainement\/cardio$/);

    // Chronomètre remis à zéro, séance enregistrée sur le serveur (marche, durée ≥ 1 s).
    await expect(page.getByTestId('stopwatch-start')).toBeVisible();
    await expect(page.getByTestId('cardio-item')).toHaveCount(before + 1);
    const list = await serverSessions(page);
    expect(list).toHaveLength(before + 1);
    expect(list[0]!.activity).toBe('walk');
    expect(list[0]!.duration_s).toBeGreaterThanOrEqual(1);
  });

  test('hors ligne : séance gardée sur l’appareil puis synchronisée au retour du réseau', async ({ page, context }) => {
    const runs = async () => (await serverSessions(page)).filter((x) => x.activity === 'run').length;
    const before = await runs();
    await page.goto('/entrainement/cardio/nouveau');
    await page.getByTestId('cardio-activity-run').click();
    await page.getByTestId('cardio-duration-min').fill('20');
    await page.getByTestId('cardio-distance').fill('3');

    await context.setOffline(true);
    await page.getByTestId('cardio-save').click();
    await expect(page.getByText(/sur l’appareil/)).toBeVisible();
    await expect(page).toHaveURL(/\/entrainement\/cardio$/);
    // Séance en attente affichée dans l'historique (même si la liste du serveur est injoignable), absente du serveur.
    const pending = page.getByTestId('cardio-item').filter({ hasText: /En attente de synchronisation/ });
    await expect(pending).toHaveCount(1);
    await expect(pending).toContainText(/3\skm/);
    expect(await runs()).toBe(before);

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(runs, { timeout: 15_000 }).toBe(before + 1);
    expect((await serverSessions(page)).find((x) => x.activity === 'run' && x.duration_s === 1200)?.distance_m).toBe(3000);
    await page.reload();
    await expect(page.getByTestId('cardio-item').filter({ hasText: /En attente de synchronisation/ })).toHaveCount(0);
  });
});
