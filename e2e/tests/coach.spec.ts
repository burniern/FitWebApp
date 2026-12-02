import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CoachSuggestion, ExerciseHistoryPage, GymEquipment, GymLocation, Workout, WorkoutUpsert } from '../../shared/types';
import {
  apiLogin,
  baseUrl,
  completeOnboardingApi,
  createAccountViaApi,
  CSRF_HEADERS,
  loadAccount,
  saveAccount,
  shot,
} from './helpers';

/**
 * Phase 11 : coach de musculation (docs/COACH.md) — matériel réel, double progression, séance proposée sans IA,
 * historique série par série, stagnation. Compte dédié (les specs « Entraînement » gardent leur historique).
 * Aucun service externe.
 */
test.describe.configure({ mode: 'serial' });
// Captures « iPhone 14 » en densité 2 (lisibles et légères).
test.use({ deviceScaleFactor: 2 });

const KEY = 'coach';
const BENCH = { id: 'Barbell_Bench_Press_-_Medium_Grip', name: 'Développé couché à la barre, prise moyenne' };
const CURL = { id: 'Dumbbell_Bicep_Curl', name: 'Curl biceps aux haltères' };
const PRESS = { id: 'Leg_Press', name: 'Presse à cuisses' };
const SHOULDER = { id: 'Dumbbell_Shoulder_Press', name: 'Développé épaules aux haltères' };

/** Connexion du compte dédié au coach (créé à la première utilisation, cookie réutilisé). */
async function loginCoach(page: Page): Promise<void> {
  let account = loadAccount(KEY);
  if (!account) {
    saveAccount(KEY, await createAccountViaApi({ prefix: 'coach', displayName: 'Testeur coach' }), null);
    account = loadAccount(KEY)!;
  }
  let ok = false;
  if (account.session) {
    await page.context().addCookies([{ name: 'fw_session', value: account.session, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
    ok = (await page.request.get('/api/auth/me')).status() === 200;
  }
  if (!ok) {
    await page.context().clearCookies();
    await apiLogin(page.request, account, KEY);
    const cookie = (await page.context().cookies(baseUrl())).find((c) => c.name === 'fw_session');
    saveAccount(KEY, { ...account, lastStep: loadAccount(KEY)?.lastStep ?? account.lastStep }, cookie?.value ?? null);
  }
  const me = (await (await page.request.get('/api/auth/me')).json()) as { onboarded: boolean };
  if (!me.onboarded) await completeOnboardingApi(page.request);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await page.waitForLoadState('networkidle');
}

async function gear(page: Page): Promise<{ location: GymLocation; byKind: (k: GymEquipment['kind']) => GymEquipment }> {
  const list = (await (await page.request.get('/api/coach/locations')).json()) as GymLocation[];
  const location = list.find((l) => l.is_default)!;
  return { location, byKind: (k) => location.equipment.find((e) => e.kind === k)! };
}

const card = (page: Page, name: string): Locator => page.locator(`[data-testid="session-exercise"][aria-label="${name}"]`);

async function addExercise(page: Page, search: string, name: string): Promise<Locator> {
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill(search);
  await page.getByTestId('picker-result').filter({ has: page.getByText(name, { exact: true }) }).first().click();
  const c = card(page, name);
  await expect(c).toBeVisible();
  return c;
}

/** Valide une série (charge et répétitions déjà saisies) puis passe le minuteur de repos. */
async function validate(page: Page, row: Locator): Promise<void> {
  await row.getByTestId('set-done').click();
  await expect(row).toHaveAttribute('data-done', 'true');
  const skip = page.getByTestId('rest-timer-skip');
  try {
    await skip.click({ timeout: 2_000 });
  } catch {
    /* pas de minuteur */
  }
  await expect(page.getByTestId('rest-timer')).toHaveCount(0);
}

/** Clique n fois sur un bouton (saisie rapide −/+). */
async function tap(loc: Locator, n: number): Promise<void> {
  for (let i = 0; i < n; i++) await loc.click();
}

async function startFreeSession(page: Page): Promise<void> {
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  await expect(page.getByTestId('session-location')).toContainText('Salle');
}

async function finish(page: Page): Promise<void> {
  await page.getByTestId('session-finish').click();
  const drop = page.getByTestId('finish-drop-undone');
  if (await drop.isVisible().catch(() => false)) await drop.click();
  await page.getByTestId('finish-confirm').click();
  await expect(page).toHaveURL(/\/entrainement\/seance\/[0-9a-f-]+\/resume$/);
}

async function discard(page: Page): Promise<void> {
  await page.getByTestId('session-discard').click();
  await page.getByTestId('confirm-delete').click();
  await expect(page).toHaveURL(/\/entrainement$/);
}

test.describe('Coach de musculation', () => {
  test.beforeEach(async ({ page }) => {
    test.setTimeout(150_000);
    await loginCoach(page);
  });

  test('Mon matériel : haltères 2–30 kg, barre 20 kg + disques, machine au pas de 7 kg liée à la presse', async ({ page }) => {
    // Hub : deux grands boutons et la carte « Mon matériel ».
    await page.goto('/entrainement');
    await expect(page.getByTestId('coach-propose')).toBeVisible();
    await expect(page.getByTestId('coach-own-session')).toBeVisible();
    await expect(page.getByTestId('training-gear')).toContainText('Salle');
    for (const id of ['coach-propose', 'coach-own-session', 'training-gear']) {
      expect((await page.getByTestId(id).boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    await shot(page, 'p11-01a-hub-non-configure');
    await page.getByTestId('training-gear').click();
    await expect(page).toHaveURL(/\/profil\/materiel$/);

    // Haltères : générateur par défaut 2 à 30 kg par 2 kg.
    await page.getByTestId('gear-equipment-add-dumbbells').click();
    await expect(page.getByTestId('gear-preview')).toContainText('15 charges');
    await page.getByTestId('gear-save').click();
    await expect(page.getByTestId('gear-equipment-item')).toHaveCount(1);

    // Barre olympique 20 kg + disques 1,25 / 2,5 / 5 / 10 / 20 × 2 paires (valeurs par défaut).
    await page.getByTestId('gear-equipment-add-barbell').click();
    await expect(page.getByTestId('gear-bar-weight')).toHaveValue('20');
    await expect(page.getByTestId('gear-plate-kg')).toHaveCount(5);
    await page.getByTestId('gear-save').click();
    await expect(page.getByTestId('gear-equipment-item')).toHaveCount(2);

    // Machine : presse à cuisses, pas de 7 kg, 7 à 140 kg, associée à l'exercice « Presse à cuisses ».
    await page.getByTestId('gear-equipment-add-machine').click();
    await page.getByTestId('gear-equipment-name').fill('Presse à cuisses Technogym');
    await page.getByTestId('gear-machine-step').fill('7');
    await page.getByTestId('gear-machine-min').fill('7');
    await page.getByTestId('gear-machine-max').fill('140');
    await page.getByTestId('gear-machine-link').click();
    await page.getByTestId('picker-search').fill('presse à cuisses');
    await page.getByTestId('picker-result').filter({ has: page.getByText(PRESS.name, { exact: true }) }).first().click();
    await expect(page.getByTestId('gear-machine-exercise')).toContainText(PRESS.name);
    await expect(page.getByTestId('gear-preview')).toContainText('7 – 14 – 21');
    await page.getByTestId('gear-save').click();
    await expect(page.getByTestId('gear-equipment-item')).toHaveCount(3);
    await expect(page.getByText('Matériel enregistré.')).toHaveCount(0, { timeout: 15_000 }); // toasts disparus
    await shot(page, 'p11-06-mon-materiel', { fullPage: true });

    const { location, byKind } = await gear(page);
    expect(location.name).toBe('Salle');
    expect(byKind('dumbbells')).toMatchObject({ mode: 'fixed', weights_kg: Array.from({ length: 15 }, (_, i) => 2 + 2 * i) });
    expect(byKind('barbell')).toMatchObject({ bar_kg: 20 });
    expect(new Set((byKind('barbell') as Extract<GymEquipment, { kind: 'barbell' }>).plates_kg.map((p) => `${p.kg}x${p.pairs}`))).toEqual(
      new Set(['20x2', '10x2', '5x2', '2.5x2', '1.25x2']),
    );
    expect(byKind('machine')).toMatchObject({ step_kg: 7, min_kg: 7, max_kg: 140, exercise_ids: [PRESS.id] });

    // Fourchette 8–12 × 3 séries pour les exercices du test (réglage par exercice, comme depuis la fiche).
    for (const id of [BENCH.id, CURL.id, PRESS.id]) {
      const res = await page.request.put(`/api/coach/targets/${id}`, { headers: CSRF_HEADERS, data: { rep_min: 8, rep_max: 12, work_sets: 3 } });
      expect(res.status(), await res.text()).toBe(200);
    }
  });

  test('séance libre : première fois (série test) → nouvelle séance avec badges et sauts réels → récapitulatif → historique série par série', async ({ page }) => {
    const { byKind } = await gear(page);
    await page.goto('/entrainement');
    await expect(page.getByTestId('training-gear')).toContainText('Salle · 3 équipements');
    await shot(page, 'p11-01-hub');

    // ── Séance 1 : première fois, série test, saisie charge × répétitions ──
    await startFreeSession(page);
    const bench = await addExercise(page, 'développé couché', BENCH.name);
    await expect(bench.getByTestId('coach-badge')).toHaveText('Première fois : série test');
    await expect(bench.getByTestId('equipment-select')).toHaveValue(String(byKind('barbell').id));
    let rows = bench.getByTestId('set-row');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0).getByTestId('set-reps')).toHaveValue('8');
    await expect(rows.nth(0).getByTestId('set-weight')).toHaveValue('');
    await rows.nth(0).getByTestId('set-weight').fill('60');
    await expect(bench.getByTestId('plate-loading')).toContainText('Barre 20 kg + de chaque côté : 20');
    await tap(rows.nth(0).getByTestId('set-reps-up'), 4); // 8 → 12 au pouce
    await expect(rows.nth(0).getByTestId('set-reps')).toHaveValue('12');
    await validate(page, rows.nth(0));
    for (const i of [1, 2]) {
      await expect(rows.nth(i).getByTestId('set-weight')).toHaveValue('60'); // charge propagée
      await rows.nth(i).getByTestId('set-reps').fill('12');
      await validate(page, rows.nth(i));
    }

    const curl = await addExercise(page, 'curl biceps', CURL.name);
    await expect(curl.getByTestId('coach-badge')).toHaveText('Première fois : série test');
    await expect(curl.getByTestId('equipment-select')).toHaveValue(String(byKind('dumbbells').id));
    rows = curl.getByTestId('set-row');
    await rows.nth(0).getByTestId('set-weight').fill('20');
    for (const i of [0, 1, 2]) {
      await rows.nth(i).getByTestId('set-reps').fill('12');
      await validate(page, rows.nth(i));
    }

    const press = await addExercise(page, 'presse à cuisses', PRESS.name);
    await expect(press.getByTestId('equipment-select')).toHaveValue(String(byKind('machine').id)); // lien machine ↔ exercice
    rows = press.getByTestId('set-row');
    await rows.nth(0).getByTestId('set-weight').fill('70');
    for (const [i, reps] of [12, 11, 10].entries()) {
      await rows.nth(i).getByTestId('set-reps').fill(String(reps));
      await validate(page, rows.nth(i));
    }
    await finish(page);
    await expect(page.getByTestId('summary-exercise')).toHaveCount(3);
    await page.getByTestId('summary-done').click();

    // ── Séance 2 : suggestions du coach selon la séance précédente ──
    await startFreeSession(page);
    const bench2 = await addExercise(page, 'développé couché', BENCH.name);
    // 3 × 12 (max de 8–12) à 60 kg → palier suivant réel de la barre : 62,5 kg (2 × 1,25), 8 rép.
    await expect(bench2.getByTestId('coach-badge')).toHaveText('+2,5 kg');
    rows = bench2.getByTestId('set-row');
    await expect(rows.nth(0).getByTestId('set-weight')).toHaveValue('62,5');
    await expect(rows.nth(0).getByTestId('set-reps')).toHaveValue('8');
    await expect(rows.nth(0).getByTestId('set-previous')).toContainText('60');
    await expect(rows.nth(0).getByTestId('set-target')).toContainText('62,5');
    await expect(bench2.getByTestId('plate-loading')).toContainText('Barre 20 kg + de chaque côté : 20 + 1,25');
    await bench2.getByTestId('coach-badge').click();
    await expect(bench2.getByTestId('coach-explain')).toContainText('on monte à 62,5 kg');

    const curl2 = await addExercise(page, 'curl biceps', CURL.name);
    // Haltères 2 à 30 kg par 2 : 20 → 22 kg.
    await expect(curl2.getByTestId('coach-badge')).toHaveText('+2 kg');
    const curlRows = curl2.getByTestId('set-row');
    await expect(curlRows.nth(0).getByTestId('set-weight')).toHaveValue('22');
    await curlRows.nth(0).getByTestId('set-weight-up').click();
    await expect(curlRows.nth(0).getByTestId('set-weight')).toHaveValue('24');
    await curlRows.nth(0).getByTestId('set-weight-down').click();
    await expect(curlRows.nth(0).getByTestId('set-weight')).toHaveValue('22');

    const press2 = await addExercise(page, 'presse à cuisses', PRESS.name);
    // 12, 11, 10 → même charge, +1 rép. sur la première série sous le max : 12, 12, 10.
    await expect(press2.getByTestId('coach-badge')).toHaveText('+1 rép.');
    const pressRows = press2.getByTestId('set-row');
    await expect(pressRows.nth(0).getByTestId('set-weight')).toHaveValue('70');
    await expect(pressRows.nth(1).getByTestId('set-reps')).toHaveValue('12');
    await expect(pressRows.nth(2).getByTestId('set-reps')).toHaveValue('10');
    // Machine au pas de 7 kg : 70 → 77 → 70.
    await pressRows.nth(0).getByTestId('set-weight-up').click();
    await expect(pressRows.nth(0).getByTestId('set-weight')).toHaveValue('77');
    await pressRows.nth(0).getByTestId('set-weight-down').click();
    await expect(pressRows.nth(0).getByTestId('set-weight')).toHaveValue('70');
    await expect(press2.getByTestId('plate-loading')).toHaveCount(0);

    // Cibles ≥ 48 px pour une main en salle.
    for (const id of ['set-reps-up', 'set-reps-down', 'set-weight-up', 'set-weight-down', 'set-done']) {
      const box = (await pressRows.nth(0).getByTestId(id).boundingBox())!;
      expect(Math.min(box.width, box.height), id).toBeGreaterThanOrEqual(48);
    }
    // Capture : carte du développé couché sous l'en-tête collant (badge, équipement, disques, séries).
    await bench2.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 150));
    await shot(page, 'p11-04-seance-en-cours');

    // Saisie rapide : la cible est pré-remplie, −/+ d'une répétition, validation d'un tap.
    for (const i of [0, 1, 2]) await validate(page, rows.nth(i)); // 62,5 × 8, 8, 8
    await validate(page, curlRows.nth(0)); // 22 × 8
    await curlRows.nth(1).getByTestId('set-reps-up').click();
    await validate(page, curlRows.nth(1)); // 22 × 9
    await tap(curlRows.nth(2).getByTestId('set-reps-up'), 2);
    await validate(page, curlRows.nth(2)); // 22 × 10
    await validate(page, pressRows.nth(0)); // 70 × 12
    await validate(page, pressRows.nth(1)); // 70 × 12
    await pressRows.nth(2).getByTestId('set-reps-up').click();
    await pressRows.nth(2).getByTestId('set-reps-up').click();
    await pressRows.nth(2).getByTestId('set-reps-down').click();
    await expect(pressRows.nth(2).getByTestId('set-reps')).toHaveValue('11');
    await validate(page, pressRows.nth(2)); // 70 × 11

    // Les séries enregistrées gardent charge, répétitions, équipement et cible du coach.
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });
    const active = (await (await page.request.get('/api/workouts/active')).json()) as Workout;
    expect(active.location_id).toBe((await gear(page)).location.id);
    const benchSets = active.sets.filter((s) => s.exercise_id === BENCH.id);
    expect(benchSets.map((s) => [s.weight_kg, s.reps, s.target_weight_kg, s.target_reps, s.equipment_id])).toEqual(
      Array.from({ length: 3 }, () => [62.5, 8, 62.5, 8, byKind('barbell').id]),
    );

    // ── Récapitulatif : progrès et prochaines cibles ──
    await finish(page);
    const sumOf = (name: string) => page.getByTestId('summary-exercise').filter({ hasText: name });
    await expect(sumOf(BENCH.name).getByTestId('summary-progress')).toHaveText('+2,5 kg par rapport à la dernière fois');
    await expect(sumOf(BENCH.name).getByTestId('summary-next-target')).toHaveText('La prochaine fois : 62,5 kg × 9, 8, 8');
    await expect(sumOf(CURL.name).getByTestId('summary-next-target')).toHaveText('La prochaine fois : 22 kg × 9, 9, 10');
    await expect(sumOf(PRESS.name).getByTestId('summary-progress')).toHaveText('+2 rép. à la même charge');
    await expect(sumOf(PRESS.name).getByTestId('summary-next-target')).toHaveText('La prochaine fois : 70 kg × 12, 12, 12');
    await shot(page, 'p11-05-recapitulatif', { fullPage: true });
    await page.getByTestId('summary-done').click();

    // ── Fiche exercice : historique série par série ──
    await page.goto(`/entrainement/exercices/${BENCH.id}`);
    await expect(page.getByTestId('exercise-next-target')).toHaveText('La prochaine fois : 62,5 kg × 9, 8, 8');
    const history = page.getByTestId('exercise-history');
    await expect(history.getByTestId('exercise-history-series')).toHaveText(['62,5 kg × 8, 8, 8', '60 kg × 12, 12, 12']);
    await expect(history.getByTestId('exercise-history-session').first()).toContainText('Salle · Barre olympique');
    await expect(history.getByTestId('exercise-history-session').first()).toContainText('Cible du coach : 62,5 kg × 8, 8, 8');
    await expect(history.getByTestId('exercise-history-session').nth(1)).toContainText('Cible du coach : série test, 8, 8, 8 rép.');
    await history.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 120));
    await shot(page, 'p11-07-fiche-exercice-historique');
    const api = (await (await page.request.get(`/api/exercises/${PRESS.id}/history?equipment_id=${byKind('machine').id}`)).json()) as ExerciseHistoryPage;
    expect(api.sessions.map((s) => s.sets.map((x) => `${x.weight_kg}×${x.reps}`).join(' '))).toEqual(['70×12 70×12 70×11', '70×12 70×11 70×10']);
  });

  test('« Le coach me propose une séance » : 30 min, haut du corps → aperçu → démarrer → séries pré-remplies', async ({ page }) => {
    await page.goto('/entrainement');
    await page.getByTestId('coach-propose').click();
    await expect(page).toHaveURL(/\/entrainement\/coach$/);
    await page.getByTestId('coach-minutes-30').click();
    await expect(page.getByTestId('coach-minutes-value')).toHaveText('30 min');
    await page.getByTestId('coach-focus-upper').click();
    await shot(page, 'p11-02-coach-formulaire', { fullPage: true });
    await page.getByTestId('coach-generate').click();

    const items = page.getByTestId('coach-exercise');
    await expect(items.first()).toBeVisible();
    const count = await items.count();
    expect(count).toBeGreaterThanOrEqual(2);
    await expect(page.getByTestId('coach-estimated')).toContainText('min');
    // Chaque exercice a une cible (charge × répétitions) et un badge du coach.
    for (let i = 0; i < count; i++) {
      await expect(items.nth(i).getByTestId('coach-target')).toContainText('×');
      await expect(items.nth(i).getByTestId('coach-badge')).toBeVisible();
    }
    // Développé couché déjà pratiqué (62,5 × 8, 8, 8) : même charge, +1 rép. si proposé.
    const bench = items.filter({ hasText: BENCH.name });
    if (await bench.count()) await expect(bench.getByTestId('coach-target')).toContainText('62,5 kg');
    await shot(page, 'p11-03-coach-apercu', { fullPage: true });

    await page.getByTestId('coach-start').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    await expect(page.getByTestId('session-exercise')).toHaveCount(count);
    await expect(page.getByTestId('sync-status')).toHaveAttribute('data-status', 'synced', { timeout: 10_000 });
    const active = (await (await page.request.get('/api/workouts/active')).json()) as Workout;
    const working = active.sets.filter((s) => !s.is_warmup);
    expect(working.length).toBeGreaterThanOrEqual(count * 2);
    // Séries pré-remplies avec les cibles du coach.
    expect(working.every((s) => s.reps !== null && s.reps === s.target_reps)).toBe(true);
    const firstRow = page.getByTestId('session-exercise').first().getByTestId('set-row').first();
    await expect(firstRow.getByTestId('set-reps')).not.toHaveValue('');
    await expect(firstRow.getByTestId('set-target')).toBeVisible();
    if (await bench.count()) {
      const benchWorking = active.sets.filter((s) => s.exercise_id === BENCH.id && !s.is_warmup);
      expect(benchWorking.every((s) => s.weight_kg === 62.5)).toBe(true);
    }
    await discard(page);
  });

  test('stagnation après 3 séances identiques : badge et conseils, sans modification de charge', async ({ page }) => {
    const { location, byKind } = await gear(page);
    const dumbbells = byKind('dumbbells');
    // Historique créé via l'API : 3 séances terminées à 20 kg × 10, 10, 10 avec les haltères.
    for (const daysAgo of [9, 6, 3]) {
      const id = randomUUID();
      const startedAt = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      const body: WorkoutUpsert = {
        id,
        name: `Épaules J-${daysAgo}`,
        status: 'active',
        started_at: startedAt,
        ended_at: null,
        template_id: null,
        program_id: null,
        program_day_index: null,
        notes: null,
        location_id: location.id,
        sets: [0, 1, 2].map((i) => ({
          id: randomUUID(),
          exercise_id: SHOULDER.id,
          exercise_order: 0,
          set_index: i,
          reps: 10,
          weight_kg: 20,
          rest_s: 90,
          done: true,
          is_warmup: false,
          completed_at: startedAt,
          equipment_id: dumbbells.id,
        })),
      };
      const put = await page.request.put(`/api/workouts/${id}`, { headers: CSRF_HEADERS, data: body });
      expect(put.status(), await put.text()).toBe(200);
      expect((await page.request.post(`/api/workouts/${id}/finish`, { headers: CSRF_HEADERS })).status()).toBe(200);
    }
    const [sg] = (await (await page.request.get(`/api/coach/suggestions?exercise_ids=${SHOULDER.id}`)).json()) as CoachSuggestion[];
    expect(sg).toMatchObject({ stagnation: true, weight_kg: 20, equipment_id: dumbbells.id });

    await startFreeSession(page);
    const shoulder = await addExercise(page, 'développé épaules', SHOULDER.name);
    await expect(shoulder.getByTestId('stagnation-badge')).toBeVisible();
    await expect(shoulder.getByTestId('set-row').first().getByTestId('set-weight')).toHaveValue('20'); // aucune baisse automatique
    await shoulder.getByTestId('stagnation-badge').click();
    const tips = page.getByTestId('stagnation-tips');
    await expect(tips).toContainText('Sommeil');
    await expect(tips).toContainText('Vérifier mes objectifs');
    await expect(tips).toContainText('Décharge');
    await page.getByRole('button', { name: 'Compris' }).click();
    await discard(page);

    await page.goto(`/entrainement/exercices/${SHOULDER.id}`);
    await expect(page.getByTestId('stagnation-badge')).toContainText('Stagnation');
    await expect(page.getByTestId('exercise-history-series')).toHaveText(['20 kg × 10, 10, 10', '20 kg × 10, 10, 10', '20 kg × 10, 10, 10']);
  });
});
