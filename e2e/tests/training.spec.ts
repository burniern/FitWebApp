import { expect, test, type Page } from '@playwright/test';
import type { PersonalRecord, Program, Workout, WorkoutSummary } from '../../shared/types';
import { login } from './helpers';

/**
 * Phase 4 : entraînement. Programme tout fait, séance en cours (pré-remplissage, minuteur, hors ligne +
 * rechargement), fin de séance, historique, records, modèles, rotation du programme.
 * Aucun service externe : pas de clé Anthropic (bouton IA masqué), images d'exercices injoignables.
 */
test.describe.configure({ mode: 'serial' });

const PROGRAM = 'Full body 3×/semaine';
const SQUAT = 'Squat à la barre';

const nav = (page: Page) => page.getByRole('navigation', { name: 'Navigation principale' });

async function serverActive(page: Page): Promise<Workout | null> {
  const res = await page.request.get('/api/workouts/active');
  expect(res.status()).toBe(200);
  return (await res.json()) as Workout | null;
}

async function finishSession(page: Page) {
  await page.getByTestId('session-finish').click();
  const drop = page.getByTestId('finish-drop-undone');
  if (await drop.isVisible().catch(() => false)) await drop.click();
  await page.getByTestId('finish-confirm').click();
  await expect(page).toHaveURL(/\/entrainement\/seance\/[0-9a-f-]+\/resume$/);
  await expect(page.getByRole('heading', { name: 'Séance terminée' })).toBeVisible();
}

test.describe('Entraînement', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('programme → séance (minuteur, hors ligne + rechargement, synchro) → récapitulatif → historique → rotation', async ({ page, context }) => {
    // Programmes : bouton IA masqué (pas de clé), activation du full body.
    await nav(page).getByRole('link', { name: 'Entraînement' }).click();
    await expect(page).toHaveURL(/\/entrainement$/);
    await page.getByTestId('training-nav-programs').click();
    await expect(page.getByTestId('program-item').first()).toBeVisible();
    await expect(page.getByTestId('program-generate')).toHaveCount(0);
    await page.getByTestId('program-item').filter({ hasText: PROGRAM }).first().click();
    await page.getByTestId('program-activate').first().click();
    await expect(page.getByTestId('program-deactivate')).toBeVisible();

    // Hub : prochaine séance = jour A.
    await page.goto('/entrainement');
    const card = page.getByTestId('training-active-program');
    await expect(card).toContainText(PROGRAM);
    await expect(card).toContainText('Prochaine séance : Séance A');
    await expect(card).toContainText('Jour 1/2');
    await page.getByTestId('training-start-program-day').click();

    // Écran séance : séries pré-remplies depuis le programme (3 × 6-8 → 6 reps).
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    const squat = page.getByTestId('session-exercise').filter({ hasText: SQUAT });
    await expect(squat).toBeVisible();
    await expect(page.getByTestId('session-exercise')).toHaveCount(6);
    const rows = squat.getByTestId('set-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).getByTestId('set-reps')).toHaveValue('6');

    // Série 1 : 60 kg × 8, validée → minuteur (2:30) → « Passer ».
    await rows.nth(0).getByTestId('set-weight').fill('60');
    await rows.nth(0).getByTestId('set-reps').fill('8');
    await rows.nth(0).getByTestId('set-done').click();
    await expect(rows.nth(0)).toHaveAttribute('data-done', 'true');
    const timer = page.getByTestId('rest-timer');
    await expect(timer).toBeVisible();
    await expect(page.getByTestId('rest-timer-remaining')).toHaveText(/^2:(2\d|30)$/);
    await page.getByTestId('rest-timer-skip').click();
    await expect(timer).toHaveCount(0);
    // La charge validée se propage aux séries suivantes non faites.
    await expect(rows.nth(1).getByTestId('set-weight')).toHaveValue('60');

    // Série 2 : validée, le minuteur repart.
    await rows.nth(1).getByTestId('set-reps').fill('8');
    await rows.nth(1).getByTestId('set-done').click();
    await expect(timer).toBeVisible();
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });
    expect((await serverActive(page))!.sets.filter((s) => s.done)).toHaveLength(2);

    // Hors ligne : série 3 modifiée et validée, puis rechargement de la page.
    await context.setOffline(true);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'offline');
    await rows.nth(2).getByTestId('set-weight').fill('62,5');
    await rows.nth(2).getByTestId('set-done').click();
    await expect(rows.nth(2)).toHaveAttribute('data-done', 'true');
    await page.waitForTimeout(300); // écriture IndexedDB
    await page.reload();

    // Séance et minuteur restaurés (IndexedDB + horodatage de fin).
    const squatAfter = page.getByTestId('session-exercise').filter({ hasText: SQUAT });
    await expect(squatAfter).toBeVisible();
    const rowsAfter = squatAfter.getByTestId('set-row');
    await expect(squatAfter.locator('[data-testid="set-row"][data-done]')).toHaveCount(3);
    await expect(rowsAfter.nth(2).getByTestId('set-weight')).toHaveValue('62,5');
    await expect(page.getByTestId('rest-timer')).toBeVisible();
    await expect(page.getByTestId('rest-timer-remaining')).toHaveText(/^2:[0-2]\d$/);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'offline');

    // Retour du réseau → synchronisation.
    await context.setOffline(false);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
    const synced = (await serverActive(page))!;
    expect(synced.sets.filter((s) => s.done).map((s) => s.weight_kg)).toEqual([60, 60, 62.5]);

    // Fin de séance (séries non validées supprimées) → récapitulatif.
    await page.getByTestId('rest-timer-skip').click();
    await finishSession(page);
    await expect(page.getByTestId('summary-sets')).toHaveText('3');
    await expect(page.getByTestId('summary-volume')).toContainText('kg');
    await expect(page.getByTestId('summary-records')).toContainText('Pas de nouveau record');
    expect(await serverActive(page)).toBeNull();
    await page.getByTestId('summary-done').click();

    // Hub : la rotation a avancé au jour B.
    await expect(page).toHaveURL(/\/entrainement$/);
    await expect(page.getByTestId('training-active-program')).toContainText('Prochaine séance : Séance B');
    await expect(page.getByTestId('training-active-program')).toContainText('Jour 2/2');

    // Historique.
    await page.getByTestId('training-nav-history').click();
    const item = page.getByTestId('history-item').filter({ hasText: 'Séance A' });
    await expect(item).toHaveCount(1);
    await item.click();
    await expect(page.getByText('6 × 62,5 kg')).toBeVisible();

    // Tableau de bord : prochaine séance du programme = jour B.
    await nav(page).getByRole('link', { name: 'Aujourd’hui' }).or(nav(page).getByRole('link', { name: "Aujourd'hui" })).first().click();
    await expect(page.getByText(/Prochaine séance : Séance B/)).toBeVisible();
    const programs = (await (await page.request.get('/api/programs')).json()) as Program[];
    expect(programs.find((p) => p.name === PROGRAM)).toMatchObject({ active: true, next_day_index: 1 });
  });

  test('seconde séance avec une charge supérieure → record dans le récapitulatif et dans Progrès › Records', async ({ page }) => {
    await page.goto('/entrainement');
    // Phase 11 : « Je fais ma séance » → séance libre.
    await page.getByTestId('coach-own-session').click();
    await page.getByTestId('training-start-empty').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    await page.getByTestId('session-add-exercise').click();
    await page.getByTestId('picker-search').fill('squat');
    // Classement : « Squat à la barre » (courant, déjà pratiqué) en tête.
    await expect(page.getByTestId('picker-result').first()).toContainText(SQUAT);
    await page.getByTestId('picker-result').first().click();

    const squat = page.getByTestId('session-exercise').filter({ hasText: SQUAT });
    await expect(squat).toBeVisible();
    // Pré-rempli avec la dernière séance (3 séries, « précédent » affiché).
    const rows = squat.getByTestId('set-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).getByTestId('set-previous')).toContainText('60');
    await rows.nth(0).getByTestId('set-weight').fill('70');
    await rows.nth(0).getByTestId('set-reps').fill('8');
    await rows.nth(0).getByTestId('set-done').click();
    await page.getByTestId('rest-timer-skip').click();
    await finishSession(page);

    const records = page.getByTestId('summary-record');
    await expect(records.filter({ hasText: 'Charge max' })).toContainText(SQUAT);
    await expect(records.filter({ hasText: 'Charge max' })).toContainText('70');
    await expect(records.filter({ hasText: '1RM estimé' })).toHaveCount(1);
    await page.getByTestId('summary-done').click();

    await nav(page).getByRole('link', { name: 'Progrès' }).click();
    await page.getByRole('tab', { name: 'Records' }).click();
    const rec = page.getByTestId('records-item').filter({ hasText: SQUAT });
    await expect(rec).toContainText('70 kg × 8');
    const api = (await (await page.request.get('/api/records')).json()) as PersonalRecord[];
    expect(api.find((r) => r.exercise_name === SQUAT)).toMatchObject({ max_weight_kg: 70, max_weight_reps: 8 });
    // Fiche exercice (depuis les records) : graphique de progression.
    await rec.click();
    await expect(page.getByTestId('exercise-progress-chart').first()).toBeVisible();
  });

  test('création d’un modèle puis démarrage depuis le modèle', async ({ page }) => {
    await page.goto('/entrainement/modeles/nouveau');
    await page.getByTestId('template-name').fill('Haut du corps E2E');
    await page.getByTestId('template-add-exercise').click();
    await page.getByTestId('picker-search').fill('développé couché');
    await expect(page.getByTestId('picker-result').first()).toContainText('Développé couché');
    await page.getByTestId('picker-result').first().click();
    await expect(page.getByTestId('editor-exercise')).toHaveCount(1);
    await page.getByTestId('template-save').click();
    await expect(page).toHaveURL(/\/entrainement\/modeles$/);

    await page.getByRole('button', { name: 'Démarrer Haut du corps E2E' }).click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    await expect(page.getByTestId('session-name')).toHaveValue('Haut du corps E2E');
    await expect(page.getByTestId('session-exercise')).toHaveCount(1);
    await expect(page.getByTestId('session-exercise').first()).toContainText('Développé couché');
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });
    expect((await serverActive(page))?.name).toBe('Haut du corps E2E');

    // Démarrer depuis le hub alors qu'une séance est en cours → proposition de reprise.
    await page.goto('/entrainement');
    await expect(page.getByTestId('training-resume')).toBeVisible();
    await page.getByTestId('coach-own-session').click();
    await page.getByTestId('training-start-template').click();
    await page.getByTestId('training-template-option').filter({ hasText: 'Haut du corps E2E' }).click();
    await page.getByTestId('resume-workout').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);

    // Abandon : la séance disparaît du serveur et n'entre pas dans l'historique.
    await page.getByTestId('session-discard').click();
    await page.getByTestId('confirm-delete').click();
    await expect(page).toHaveURL(/\/entrainement$/);
    await expect.poll(() => serverActive(page)).toBeNull();
    const history = (await (await page.request.get('/api/workouts')).json()) as WorkoutSummary[];
    expect(history.map((w) => w.name)).not.toContain('Haut du corps E2E');
  });
});
