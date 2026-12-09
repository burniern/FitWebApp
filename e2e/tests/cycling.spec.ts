import { expect, test, type Page } from '@playwright/test';
import type { CyclingResponse, Dashboard } from '../../shared/types';
import { digitsOnly, login } from './helpers';

/**
 * Phase 18 : objectifs différents les jours d'entraînement et les jours de repos. Activer le réglage (Profil ›
 * Objectifs), faire une séance, vérifier que l'objectif du jour passe à celui d'un jour d'entraînement, puis forcer
 * « jour de repos ». Compte dédié : le réglage ne doit pas modifier les objectifs des autres specs.
 */
test.describe.configure({ mode: 'serial' });

const ACCOUNT = 'cyclage';

async function cycling(page: Page): Promise<CyclingResponse> {
  const res = await page.request.get('/api/cycling');
  expect(res.status()).toBe(200);
  return (await res.json()) as CyclingResponse;
}

async function finishSession(page: Page) {
  await page.getByTestId('session-finish').click();
  const drop = page.getByTestId('finish-drop-undone');
  if (await drop.isVisible().catch(() => false)) await drop.click();
  await page.getByTestId('finish-confirm').click();
  await expect(page).toHaveURL(/\/entrainement\/seance\/[0-9a-f-]+\/resume$/);
}

test('activer le réglage, faire une séance : objectif du jour d’entraînement, puis forcer « jour de repos »', async ({ page }) => {
  test.setTimeout(90_000);
  await login(page, { account: ACCOUNT });
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });

  // Réglage désactivé : pas de badge sur Aujourd'hui.
  await expect(page.getByTestId('targets-kcal')).toBeVisible();
  await expect(page.getByTestId('day-type')).toHaveCount(0);

  // 1. Profil › Objectifs : activer, 3 jours par semaine, aperçu puis enregistrement.
  await page.goto('/profil/objectifs');
  const toggle = page.getByTestId('cycling-enabled');
  await toggle.scrollIntoViewIfNeeded();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await page.getByTestId('cycling-source-manual').click();
  await page.getByTestId('cycling-days-3').click();
  await expect(page.getByTestId('cycling-training-kcal')).toBeVisible();
  const base = (await cycling(page)).plan!.base.kcal;
  expect(digitsOnly(await page.getByTestId('cycling-average-kcal').textContent())).toBe(`${base}kcal`);
  await page.getByTestId('profile-save').click();
  await expect(page).toHaveURL(/\/profil$/);

  const { settings, plan } = await cycling(page);
  expect(settings).toMatchObject({ enabled: true, training_days_source: 'manual', training_days_per_week: 3 });
  expect(plan!.training.kcal).toBeGreaterThan(base);
  expect(plan!.rest.kcal).toBeLessThan(base);

  // 2. Aujourd'hui sans séance : jour de repos.
  await nav.getByRole('link', { name: "Aujourd'hui" }).click();
  const badge = page.getByTestId('day-type');
  await expect(badge).toHaveAttribute('data-day-type', 'rest');
  expect(digitsOnly(await page.getByTestId('targets-kcal').textContent())).toBe(String(plan!.rest.kcal));

  // 3. Une séance libre (une série de squat).
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill('squat');
  await page.getByTestId('picker-result').first().click();
  const row = page.getByTestId('set-row').first();
  await row.getByTestId('set-weight').fill('40');
  await row.getByTestId('set-reps').fill('10');
  await row.getByTestId('set-done').click();
  const skip = page.getByTestId('rest-timer-skip');
  if (await skip.isVisible().catch(() => false)) await skip.click();
  await finishSession(page);
  await page.getByTestId('summary-done').click();

  // 4. Objectif du jour : celui d'un jour d'entraînement.
  await nav.getByRole('link', { name: "Aujourd'hui" }).click();
  await expect(badge).toHaveAttribute('data-day-type', 'training');
  await expect(badge).toContainText('Séance du jour');
  expect(digitsOnly(await page.getByTestId('day-type-target').textContent())).toContain(String(plan!.training.kcal));
  expect(digitsOnly(await page.getByTestId('targets-kcal').textContent())).toBe(String(plan!.training.kcal));

  // 5. Forcer « jour de repos » (séance décidée puis finalement comptée comme repos).
  await page.getByTestId('day-type-switch').click();
  await expect(badge).toHaveAttribute('data-day-type', 'rest');
  await expect(badge).toContainText('Choisi par vous');
  await expect.poll(async () => digitsOnly(await page.getByTestId('targets-kcal').textContent())).toBe(String(plan!.rest.kcal));
  const dash = (await (await page.request.get('/api/dashboard')).json()) as Dashboard;
  expect(dash.training_day).toBe(true); // détection seule
  expect(dash.day_plan).toMatchObject({ type: 'rest', source: 'manual', detected: 'training' });
  expect(dash.targets!.kcal).toBe(plan!.rest.kcal);

  // Le journal du jour applique le même objectif.
  const diary = (await (await page.request.get(`/api/diary/${dash.date}`)).json()) as { targets: { kcal: number } };
  expect(diary.targets.kcal).toBe(plan!.rest.kcal);

  // Retour à la détection.
  await page.getByTestId('day-type-switch').click();
  await expect(badge).toHaveAttribute('data-day-type', 'training');
  await expect(badge).toContainText('Séance du jour');
});
