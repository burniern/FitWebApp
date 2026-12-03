import { expect, test, type Page } from '@playwright/test';
import { login, shot } from './helpers';

/**
 * Phase 13 : mode salle de la séance en cours (une série à la fois, très gros chiffres, gros boutons).
 * Exécutée par les projets « iphone » (bouton « Mode salle ») et « tablette » (820 × 1180 : proposé
 * automatiquement, puis paysage 1180 × 820 : saisie à gauche, minuteur et actions à droite).
 */

const SQUAT = 'Squat à la barre';

const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test.beforeEach(async ({ page }) => {
  await login(page);
});

test('mode salle : proposé sur tablette, série faite → suivante, paysage, préférence mémorisée', async ({ page }) => {
  const tablet = page.viewportSize()!.width >= 768;
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill('squat');
  await expect(page.getByTestId('picker-result').first()).toContainText(SQUAT);
  await page.getByTestId('picker-result').first().click();
  await expect(page.getByTestId('session-exercise').filter({ hasText: SQUAT })).toBeVisible();

  // Tablette : proposé (jamais imposé) ; téléphone : bouton « Mode salle » dans l'en-tête.
  if (tablet) {
    await expect(page.getByTestId('gym-mode-suggest')).toBeVisible();
    await expect(page.getByTestId('gym-mode')).toHaveCount(0);
    await page.getByTestId('gym-mode-suggest-accept').click();
  } else {
    await expect(page.getByTestId('gym-mode-suggest')).toHaveCount(0);
    await page.getByTestId('gym-mode-toggle').click();
  }

  const gym = page.getByTestId('gym-mode');
  await expect(gym).toBeVisible();
  await expect(gym.getByTestId('gym-exercise-name')).toHaveText(SQUAT);
  await expect(gym.getByTestId('gym-set-position')).toContainText('Série 1 sur 3');
  expect(await noHorizontalScroll(page)).toBe(true);

  // Gros boutons (≥ 80 px) et très gros chiffres.
  const doneBox = (await gym.getByTestId('gym-set-done').boundingBox())!;
  expect(doneBox.height).toBeGreaterThanOrEqual(100);
  const plusBox = (await gym.getByTestId('gym-weight-up').boundingBox())!;
  expect(plusBox.height).toBeGreaterThanOrEqual(80);
  const fontSize = await gym.getByTestId('gym-weight').evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(60);

  await gym.getByTestId('gym-weight').fill('40');
  await gym.getByTestId('gym-reps').fill('10');
  await gym.getByTestId('gym-reps-up').click();
  await expect(gym.getByTestId('gym-reps')).toHaveValue('11');
  await shot(page, tablet ? 'p13-gym-tablette-portrait' : 'p13-gym-iphone');

  await gym.getByTestId('gym-set-done').click();
  await expect(gym.getByTestId('rest-timer')).toBeVisible();
  await expect(gym.getByTestId('gym-set-position')).toContainText('Série 2 sur 3');

  if (tablet) {
    // Paysage : saisie à gauche, minuteur et « Série faite » à droite, sans défilement horizontal.
    await page.setViewportSize({ width: 1180, height: 820 });
    await expect(gym.getByTestId('rest-timer')).toBeVisible();
    const weight = (await gym.getByTestId('gym-weight').boundingBox())!;
    const done = (await gym.getByTestId('gym-set-done').boundingBox())!;
    expect(done.x).toBeGreaterThan(weight.x + weight.width);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'p13-gym-tablette-paysage');
  }
  await gym.getByTestId('rest-timer-skip').click();
  await expect(gym.getByTestId('rest-timer')).toHaveCount(0);

  // Retour à la série 1 : marquée faite, valeurs conservées (stockage en kg).
  await gym.getByTestId('gym-prev').click();
  await expect(gym.getByTestId('gym-set-is-done')).toBeVisible();
  await expect(gym.getByTestId('gym-weight')).toHaveValue('40');
  await expect(gym.getByTestId('gym-reps')).toHaveValue('11');

  // Préférence mémorisée : le mode salle reste actif après rechargement.
  await page.reload();
  await expect(page.getByTestId('gym-mode')).toBeVisible();

  // Quitter : vue normale, la série validée y figure.
  await page.getByTestId('gym-mode-exit').click();
  await expect(page.getByTestId('gym-mode')).toHaveCount(0);
  await expect(page.getByTestId('gym-mode-suggest')).toHaveCount(0);
  const rows = page.getByTestId('session-exercise').filter({ hasText: SQUAT }).getByTestId('set-row');
  await expect(rows.nth(0)).toHaveAttribute('data-done', 'true');
  await expect(rows.nth(0).getByTestId('set-weight')).toHaveValue('40');

  // On ne garde pas cette séance : elle fausserait les specs suivantes (records, historique).
  await page.getByTestId('session-discard').click();
  await page.getByRole('button', { name: 'Abandonner', exact: true }).click();
  await expect(page).toHaveURL(/\/entrainement$/);
});
