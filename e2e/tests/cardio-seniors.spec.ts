import { expect, test, type Page } from '@playwright/test';
import type { CardioSession, CardioStats, Program } from '../../shared/types';
import { CSRF_HEADERS, login } from './helpers';

/**
 * Phase 18 : cardio (saisie en km puis en miles, records) et programmes doux (seniors) en mode grand confort,
 * avec un exercice au temps validé par le minuteur. Compte dédié (« p18 ») : n'interfère pas avec les autres specs.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(90_000);

const ACCOUNT = 'p18';
const BALANCE = 'Équilibre et prévention des chutes';

async function prefs(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

async function enterCardio(page: Page, activity: string, minutes: string, distance: string): Promise<void> {
  await page.goto('/entrainement/cardio/nouveau');
  await page.getByTestId(`cardio-activity-${activity}`).click();
  await page.getByTestId('cardio-duration-min').fill(minutes);
  await page.getByTestId('cardio-distance').fill(distance);
}

test.describe('Cardio et programmes doux', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, { account: ACCOUNT });
  });

  test('cardio : saisie en km puis en miles, stockage en mètres, records et accueil', async ({ page }) => {
    await prefs(page, { unit_system: 'metric', comfort: false, activity_to_target: false });

    // Saisie rapide en 3 champs (activité, durée, distance) : 5 km en 30 min → 6:00 /km.
    await enterCardio(page, 'run', '30', '5');
    await expect(page.getByTestId('cardio-hr')).toHaveCount(0);
    await expect(page.getByTestId('cardio-rate')).toContainText(/6:00\s\/km/);
    await page.getByTestId('cardio-save').click();
    await expect(page).toHaveURL(/\/entrainement\/cardio$/);
    await expect(page.getByTestId('record-distance')).toContainText('5');
    await expect(page.getByTestId('record-pace-5000')).toContainText(/6:00\s\/km/);

    // En miles : 4 mi en 36 min → 9:00 /mi, stocké en mètres (6437,4 m). Plus long : nouveau record de distance.
    await prefs(page, { unit_system: 'imperial' });
    await enterCardio(page, 'run', '36', '4');
    await expect(page.getByTestId('cardio-rate')).toContainText(/9:00\s\/mi/);
    await page.getByTestId('cardio-more-toggle').click();
    await page.getByTestId('cardio-rpe-6').click();
    await page.getByTestId('cardio-save').click();
    await expect(page.getByText(/Nouveau record/)).toBeVisible();
    await expect(page).toHaveURL(/\/entrainement\/cardio$/);
    await expect(page.getByTestId('record-distance')).toContainText(/4\s?mi/);
    await expect(page.getByTestId('cardio-item')).toHaveCount(2);

    const list = (await (await page.request.get('/api/cardio')).json()) as CardioSession[];
    expect(list.map((s) => s.distance_m).sort()).toEqual([5000, 6437.4]);
    expect(list.find((s) => s.distance_m === 6437.4)?.rpe).toBe(6);
    const stats = (await (await page.request.get('/api/cardio/stats')).json()) as CardioStats;
    expect(stats.records.find((r) => r.activity === 'run')?.longest_distance?.distance_m).toBe(6437.4);

    // Accueil : cardio du jour (énergie estimée), objectif calorique inchangé par défaut.
    await page.goto('/');
    await expect(page.getByTestId('dash-cardio')).toBeVisible();
    await expect(page.getByTestId('dash-activity-bonus')).toHaveCount(0);
    await prefs(page, { unit_system: 'metric' });
  });

  test('programme doux en mode grand confort : mis en avant, rappel de prudence, exercice au temps avec minuteur', async ({ page }) => {
    await prefs(page, { comfort: true, unit_system: 'metric' });
    await page.goto('/entrainement/programmes');
    // En grand confort, les programmes doux sont en tête et mis en avant.
    const gentle = page.getByTestId('programs-group-gentle');
    await expect(gentle).toBeVisible();
    await expect(page.locator('section[data-testid^="programs-group-"]').first()).toHaveAttribute('data-testid', 'programs-group-gentle');
    await expect(gentle.getByTestId('program-item')).toHaveCount(4);

    await gentle.getByTestId('program-item').filter({ hasText: BALANCE }).click();
    await expect(page.getByTestId('gentle-notice')).toContainText('En cas de doute, demandez l’avis de votre médecin.');
    await page.getByTestId('program-activate').first().click();
    await expect(page.getByTestId('program-deactivate')).toBeVisible();
    const programs = (await (await page.request.get('/api/programs')).json()) as Program[];
    expect(programs.find((p) => p.name === BALANCE)).toMatchObject({ active: true, gentle: true });

    await page.goto('/entrainement');
    await page.getByTestId('training-start-program-day').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    await expect(page.getByTestId('gentle-notice')).toBeVisible();

    // Pas de charge sur les exercices doux.
    const first = page.getByTestId('session-exercise').first();
    await expect(first.getByTestId('set-reps').first()).toBeVisible();
    await expect(first.getByTestId('set-weight')).toHaveCount(0);

    // Exercice au temps (« Tenir sur une jambe », 10-30 s) : durée cible, minuteur, série validée à la fin.
    const timed = page.getByTestId('session-exercise').filter({ has: page.getByTestId('set-timer-start') }).first();
    await timed.scrollIntoViewIfNeeded();
    await expect(timed.getByTestId('set-duration').first()).toHaveValue('10');
    await expect(timed.getByTestId('set-reps')).toHaveCount(0);
    await timed.getByTestId('set-duration-up').first().click();
    await expect(timed.getByTestId('set-duration').first()).toHaveValue('15');
    await timed.getByTestId('set-timer-start').first().click();
    await expect(timed.getByTestId('set-timer-remaining')).toBeVisible();
    await expect(timed.getByTestId('set-row').first()).toHaveAttribute('data-done', 'true', { timeout: 20_000 });
    await expect(timed.getByTestId('set-duration').first()).toHaveValue('15');

    // Série suivante : arrêt manuel après ~2 s, le temps tenu est enregistré.
    const second = timed.getByTestId('set-row').nth(1);
    await expect(timed.getByTestId('set-row').first().getByTestId('set-timer-start')).toBeDisabled();
    await second.getByTestId('set-timer-start').click();
    await page.waitForTimeout(2_200);
    await second.getByTestId('set-timer-stop').click();
    await expect(second).not.toHaveAttribute('data-done', 'true');
    const held = Number(await second.getByTestId('set-duration').inputValue());
    expect(held).toBeGreaterThanOrEqual(2);
    expect(held).toBeLessThanOrEqual(4);

    // Retour au confort standard (compte dédié : la séance en cours n'affecte pas les autres specs).
    await prefs(page, { comfort: false });
  });
});
