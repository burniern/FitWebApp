import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { PersonalRecord, Program, Workout, WorkoutTemplate } from '../../shared/types';
import { CSRF_HEADERS, login } from './helpers';

/**
 * Phase 20 « Entraînement + » au format iPhone : supersets / circuits (éditeur, séance, mode salle), échauffement
 * calculé, records au poids du corps, séance maison suivie d'étirements guidés. Un compte dédié par test : chaque
 * test démarre sa propre séance.
 */

const SQUAT = 'Squat à la barre';

async function prefs(page: Page, data: Record<string, unknown>): Promise<void> {
  const res = await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

async function addExercise(page: Page, search: string, name: string): Promise<void> {
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill(search);
  await page.getByTestId('picker-result').filter({ has: page.getByText(name, { exact: true }) }).first().click();
  await expect(page.getByTestId('session-exercise').filter({ hasText: name })).toBeVisible();
}

async function startEmpty(page: Page): Promise<void> {
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
}

test('superset dans l’éditeur de modèle, puis en séance et en mode salle : A1 → A2 sans repos, repos après le tour', async ({ page }) => {
  await login(page, { account: 'p20-superset' });
  await prefs(page, { unit_system: 'metric', comfort: false });

  // Éditeur : deux exercices groupés en superset, réglé en circuit 2 tours, repos 45 s.
  await page.goto('/entrainement/modeles/nouveau');
  await page.getByTestId('template-name').fill('Haut du corps maison');
  for (const [q, n] of [
    ['pompes', 'Pompes'],
    ['fente', 'Fente arrière'],
  ] as const) {
    await page.getByTestId('template-add-exercise').click();
    await page.getByTestId('picker-search').fill(q);
    await page.getByTestId('picker-result').filter({ has: page.getByText(n, { exact: true }) }).first().click();
  }
  await expect(page.getByTestId('editor-exercise')).toHaveCount(2);
  await page.getByTestId('editor-link-next').first().click();
  await expect(page.getByTestId('editor-group')).toContainText('Superset A');
  await expect(page.getByTestId('editor-group-label')).toHaveText(['A1', 'A2']);
  await page.getByTestId('editor-group-settings').click();
  await page.getByTestId('group-kind-circuit').click();
  await page.getByTestId('group-rounds').fill('2');
  await page.getByTestId('group-rest').fill('45');
  await page.getByTestId('group-apply').click();
  await expect(page.getByTestId('editor-group')).toContainText('Circuit A · 2 tours · repos 45 s');
  // Bouton « Enregistrer » collant : au-dessus de la barre de navigation mesurée (--nav-height).
  const nav = (await page.getByRole('navigation', { name: 'Navigation principale' }).boundingBox())!;
  const save = (await page.getByTestId('template-save').boundingBox())!;
  expect(save.y + save.height).toBeLessThanOrEqual(nav.y + 1);
  await page.getByTestId('template-save').click();
  await expect(page).toHaveURL(/\/entrainement\/modeles$/);

  const templates = (await (await page.request.get('/api/templates')).json()) as WorkoutTemplate[];
  const tpl = templates.find((x) => x.name === 'Haut du corps maison')!;
  expect(tpl.groups).toEqual([{ key: 'A', kind: 'circuit', rounds: 2, rest_s: 45 }]);
  expect(tpl.exercises.map((e) => [e.group, e.sets])).toEqual([
    ['A', 2],
    ['A', 2],
  ]);

  // Séance depuis le modèle : badges A1 / A2, enchaînement, pas de repos entre A1 et A2.
  await page.goto(`/entrainement/modeles/${tpl.id}`);
  await page.getByTestId('template-start').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  const cards = page.getByTestId('session-exercise');
  await expect(cards.nth(0).getByTestId('group-badge')).toContainText('A1 · Circuit');
  await expect(cards.nth(1).getByTestId('group-badge')).toContainText('A2 · Circuit');
  await expect(cards.nth(0).getByTestId('group-next')).toContainText('Sans repos, enchaînez');
  await expect(cards.nth(1).getByTestId('group-rest')).toContainText('45 s');

  await cards.nth(0).getByTestId('set-reps').first().fill('12');
  await cards.nth(0).getByTestId('set-done').first().click();
  await expect(cards.nth(0).getByTestId('set-row').first()).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('rest-timer')).toHaveCount(0);
  await cards.nth(1).getByTestId('set-reps').first().fill('10');
  await cards.nth(1).getByTestId('set-done').first().click();
  await expect(page.getByTestId('rest-timer')).toBeVisible();
  await page.getByTestId('rest-timer-skip').click();

  // Mode salle : tour 2, A1 puis A2 (« Ensuite : … »).
  await page.getByTestId('gym-mode-toggle').click();
  const gym = page.getByTestId('gym-mode');
  await expect(gym.getByTestId('gym-group')).toContainText('A1 · Circuit');
  await expect(gym.getByTestId('gym-group')).toContainText('Tour 2/2');
  await expect(gym.getByTestId('gym-group-next')).toBeVisible();
  await gym.getByTestId('gym-reps').fill('11');
  await gym.getByTestId('gym-set-done').click();
  await expect(gym.getByTestId('gym-group')).toContainText('A2 · Circuit');
  await expect(gym.getByTestId('rest-timer')).toHaveCount(0);
  await page.getByTestId('gym-mode-exit').click();

  // Groupes synchronisés avec le serveur (séance hors ligne comprise : état local puis PUT).
  await expect
    .poll(async () => ((await (await page.request.get('/api/workouts/active')).json()) as { groups?: unknown[] } | null)?.groups?.length ?? 0)
    .toBe(1);
  await page.getByTestId('session-discard').click();
  await page.getByRole('button', { name: /abandonner/i }).last().click();
});

test('échauffement calculé avant la première série lourde : arrondi aux disques, exclu du volume', async ({ page }) => {
  await login(page, { account: 'p20-warmup' });
  await prefs(page, { unit_system: 'metric', comfort: false });
  await startEmpty(page);
  await addExercise(page, 'squat', SQUAT);
  const card = page.getByTestId('session-exercise').filter({ hasText: SQUAT });
  await card.getByTestId('set-weight').first().fill('100');
  await card.getByTestId('set-weight').first().blur();
  await card.getByTestId('warmup-open').click();
  const steps = page.getByTestId('warmup-step');
  await expect(steps).toHaveCount(4);
  await expect(steps).toHaveText([/Barre à vide.*20\skg × 10/, /40.*40\skg × 5/, /60.*60\skg × 3/, /80.*80\skg × 1/]);
  await page.getByTestId('warmup-add').click();
  await expect(card.getByTestId('set-row')).toHaveCount(7);
  await expect(card.getByTestId('set-warmup').first()).toHaveText('É');
  await expect(card.getByTestId('warmup-open')).toHaveCount(0);

  // Échauffements validés : le volume de la séance reste à 0 tant qu'aucune série de travail n'est faite.
  for (let i = 0; i < 4; i++) {
    await card.getByTestId('set-done').nth(i).click();
    await page.getByTestId('rest-timer-skip').click();
  }
  await card.getByTestId('set-reps').nth(4).fill('5');
  await card.getByTestId('set-done').nth(4).click();
  await page.getByTestId('session-finish').click();
  await page.getByTestId('finish-confirm').click();
  await expect(page).toHaveURL(/\/resume$/);
  await expect(page.getByTestId('summary-volume')).toHaveText(/^500\s?kg$/);
  // Les échauffements restent visibles (préfixe « É ») mais ne pèsent pas dans le volume.
  await expect(page.getByTestId('summary-exercise').first()).toContainText('É 20');
  // Nombre de séries : séries de travail seulement (comme le volume et les records).
  await expect(page.getByTestId('summary-sets')).toHaveText('1');
});

test('record au poids du corps : plus de répétitions que la dernière fois → toast et Progrès', async ({ page }) => {
  await login(page, { account: 'p20-records' });
  await prefs(page, { unit_system: 'metric', comfort: false });
  // Séance précédente (API) : 12 pompes.
  const id = randomUUID();
  const set = { id: randomUUID(), exercise_id: 'FWA_Pushup', exercise_order: 0, set_index: 0, reps: 12, weight_kg: null, rest_s: 60, done: true, is_warmup: false, completed_at: '2026-12-01T08:05:00.000Z' };
  const body = { id, name: 'Avant', status: 'active', started_at: '2026-12-01T08:00:00.000Z', ended_at: null, template_id: null, program_id: null, program_day_index: null, notes: null, sets: [set] };
  expect((await page.request.put(`/api/workouts/${id}`, { headers: CSRF_HEADERS, data: body })).status()).toBe(200);
  expect((await page.request.post(`/api/workouts/${id}/finish`, { headers: CSRF_HEADERS })).status()).toBeLessThan(300);

  await startEmpty(page);
  await addExercise(page, 'pompes', 'Pompes');
  const card = page.getByTestId('session-exercise').filter({ hasText: 'Pompes' });
  await expect(card.getByTestId('set-weight')).toHaveCount(0);
  await card.getByTestId('set-reps').first().fill('15');
  await card.getByTestId('set-done').first().click();
  await page.getByTestId('session-finish').click();
  await page.getByTestId('finish-confirm').click();
  const record = page.getByTestId('summary-record').filter({ hasText: 'Max de répétitions' });
  await expect(record).toContainText('15 rép.');
  await expect(page.getByText('1 nouveau record !')).toBeVisible();

  const records = (await (await page.request.get('/api/records')).json()) as PersonalRecord[];
  expect(records.find((r) => r.exercise_id === 'FWA_Pushup')).toMatchObject({ max_reps: 15, max_weight_kg: 0 });
  await page.goto('/progres');
  await page.getByRole('tab', { name: 'Records' }).click();
  const item = page.getByTestId('records-item').filter({ hasText: 'Pompes' });
  await expect(item.getByTestId('records-reps')).toContainText('15');
  await expect(item.getByTestId('records-load')).toHaveCount(0);
});

test('séance maison en supersets puis étirements guidés des muscles travaillés', async ({ page }) => {
  await login(page, { account: 'p20-home' });
  await prefs(page, { unit_system: 'metric', comfort: false });
  await page.goto('/entrainement/programmes');
  const home = page.getByTestId('programs-group-home');
  await expect(home).toContainText('À la maison, sans matériel');
  await expect(home.getByTestId('program-item')).toHaveCount(3);
  await home.getByTestId('program-item').filter({ hasText: 'Maison intermédiaire, en supersets' }).click();
  await expect(page.getByTestId('prescription-group').first()).toContainText('Superset A');
  await page.getByTestId('program-activate').first().click();
  await expect(page.getByTestId('program-deactivate')).toBeVisible();
  const programs = (await (await page.request.get('/api/programs')).json()) as Program[];
  expect(programs.find((p) => p.name === 'Maison intermédiaire, en supersets')).toMatchObject({ active: true, home: true });

  await page.goto('/entrainement');
  await page.getByTestId('training-start-program-day').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  const pushups = page.getByTestId('session-exercise').filter({ hasText: 'Pompes' }).first();
  await expect(pushups.getByTestId('group-badge')).toContainText('A1 · Superset');
  await pushups.getByTestId('set-reps').first().fill('12');
  await pushups.getByTestId('set-done').first().click();
  const lunges = page.getByTestId('session-exercise').filter({ has: page.getByText('A2 · Superset') });
  await lunges.getByTestId('set-done').first().click();
  await page.getByTestId('rest-timer-skip').click();

  await page.getByTestId('session-finish').click();
  await page.getByTestId('finish-confirm').click();
  await expect(page).toHaveURL(/\/resume$/);

  // Étirements facultatifs : pectoraux (pompes) et jambes (fentes), étape par étape, « Passer » possible.
  await expect(page.getByTestId('stretch-offer')).toContainText('étirements pour les muscles travaillés');
  await page.getByTestId('stretch-start').click();
  await expect(page.getByTestId('stretch-step')).toBeVisible();
  await expect(page.getByTestId('stretch-position')).toContainText('Étirement 1 sur');
  await expect(page.getByTestId('set-timer-start')).toBeVisible();
  for (let i = 0; i < 12 && (await page.getByTestId('stretch-step').count()) > 0; i++) {
    await page.getByTestId('stretch-next').click();
  }
  await expect(page.getByTestId('stretch-done')).toBeVisible();
});

test('hors ligne : une séance en superset reprise après rechargement garde ses groupes, puis se synchronise', async ({ page, context, browserName }) => {
  test.skip(browserName === 'webkit', 'page.reload hors réseau provoque une erreur interne de WebKit sous Playwright : couvert sous Chromium.');
  await login(page, { account: 'p20-offline' });
  await prefs(page, { unit_system: 'metric', comfort: false });
  // Modèle en superset créé par l'API (2 tours, repos 60 s).
  const res = await page.request.post('/api/templates', {
    headers: CSRF_HEADERS,
    data: {
      name: 'Superset hors ligne',
      exercises: [
        { exercise_id: 'FWA_Pushup', sets: 2, reps: '10', rest_s: 60, group: 'A' },
        { exercise_id: 'FWA_Reverse_Lunge', sets: 2, reps: '10', rest_s: 60, group: 'A' },
      ],
      groups: [{ key: 'A', kind: 'superset', rounds: 2, rest_s: 60 }],
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const tpl = (await res.json()) as WorkoutTemplate;

  await page.goto(`/entrainement/modeles/${tpl.id}`);
  await page.getByTestId('template-start').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });

  // Hors réseau : A1 validé (pas de repos avant A2), puis rechargement.
  await context.setOffline(true);
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'offline');
  const cards = page.getByTestId('session-exercise');
  await cards.nth(0).getByTestId('set-reps').first().fill('11');
  await cards.nth(0).getByTestId('set-done').first().click();
  await expect(cards.nth(0).getByTestId('set-row').first()).toHaveAttribute('data-done', 'true');
  await expect(page.getByTestId('rest-timer')).toHaveCount(0);
  await page.waitForTimeout(300); // écriture IndexedDB
  await page.reload();

  const after = page.getByTestId('session-exercise');
  await expect(after.nth(0).getByTestId('group-badge')).toContainText('A1 · Superset');
  await expect(after.nth(1).getByTestId('group-badge')).toContainText('A2 · Superset');
  await expect(after.nth(0).getByTestId('set-row').first()).toHaveAttribute('data-done', 'true');
  // L'enchaînement reste actif : A2 validé → repos du groupe après le dernier exercice du tour.
  await after.nth(1).getByTestId('set-done').first().click();
  await expect(page.getByTestId('rest-timer')).toBeVisible();
  await page.getByTestId('rest-timer-skip').click();

  // Retour du réseau : groupes et clés de groupe synchronisés.
  await context.setOffline(false);
  await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  const active = (await (await page.request.get('/api/workouts/active')).json()) as Workout;
  expect(active.groups).toEqual([{ key: 'A', kind: 'superset', rounds: 2, rest_s: 60 }]);
  expect(active.sets.every((s) => s.group_key === 'A')).toBe(true);
  expect(active.sets.filter((s) => s.done)).toHaveLength(2);
  await page.getByTestId('session-discard').click();
  await page.getByRole('button', { name: /abandonner/i }).last().click();
});
