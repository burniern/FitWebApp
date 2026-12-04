import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { BatchPlanSummary, BatchRecipe, DiaryEntry, Recipe, Workout } from '../../shared/types';
import { CSRF_HEADERS, daysAgoISO, localISO, login, mainAccount, serverState, shot } from './helpers';

/**
 * Phase 13 : choix impérial + kJ ouvert. Tous les écrans (Aujourd'hui, Journal, ajout d'aliment, recettes, favoris,
 * Progrès, objectifs, entraînement, séance, mode salle, historique, matériel, coach, batch, profil) sont parcourus
 * avec un compte en impérial + kJ : aucune unité métrique (kg, kcal, ml, cm) ne doit rester affichée, et une
 * saisie en livres est enregistrée en kilogrammes. Le serveur, les notifications et les e-mails restent en métrique
 * (limite connue, docs/DECISIONS.md). Les grammes des nutriments et la base « pour 100 g » restent en grammes.
 */
test.describe.configure({ mode: 'serial' });

// Compte neuf à chaque exécution (y compris une nouvelle tentative) : les valeurs attendues partent d'un journal vide.
const ACCOUNT = `imperial-${Date.now().toString(36)}`;
const SQUAT_ID = 'Barbell_Squat';
const SQUAT = 'Squat à la barre';
/** Unité métrique isolée (pas « kJ », ni un mot qui contient ces lettres). */
const METRIC_UNIT = /(^|[^\p{L}])(kg|kcal|ml|cm)(?![\p{L}])/iu;

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tsx = resolve(e2eDir, '../server/node_modules/.bin/tsx');

/** Texte visible de la page (contenu, feuilles, toasts) : chaque ligne qui contient une unité métrique. */
async function metricLines(page: Page): Promise<string[]> {
  // Exclus : texte d'origine d'un site de recettes (`data-original`, contenu et non interface) et messages rédigés
  // par le serveur (`data-server-text`, avertissements du plan de batch : en métrique jusqu'à la phase 14).
  const text = await page.evaluate(() => {
    const hidden = [...document.querySelectorAll<HTMLElement>('[data-original], [data-server-text]')];
    for (const el of hidden) el.style.display = 'none';
    const t = document.body.innerText;
    for (const el of hidden) el.style.display = '';
    return t;
  });
  return text.split('\n').filter((l) => METRIC_UNIT.test(l));
}

async function expectNoMetric(page: Page, what: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect.poll(() => metricLines(page), { message: what }).toEqual([]);
}

async function api<T>(page: Page, method: 'POST' | 'PUT', url: string, data: unknown): Promise<T> {
  const res = await page.request.fetch(url, { method, data, headers: CSRF_HEADERS });
  expect(res.status(), `${method} ${url} : ${await res.text()}`).toBeLessThan(300);
  return (await res.json()) as T;
}

const per100 = (kcal: number, p: number, c: number, f: number) => ({ kcal, protein_g: p, carbs_g: c, fat_g: f });

test.describe('Impérial + kJ sur tous les écrans', () => {
  test.beforeEach(async ({ page }) => {
    await login(page, { account: ACCOUNT });
  });

  test('données en impérial : aucune unité métrique affichée, saisies converties en métrique', async ({ page }) => {
    test.setTimeout(240_000);
    const today = localISO(new Date());
    await api(page, 'PUT', '/api/account/preferences', { unit_system: 'imperial', energy_unit: 'kj', theme: 'dark', comfort: false });

    // ── Données (API, en métrique) ──
    for (const [i, kg] of [81.2, 80.6, 80].entries()) await api(page, 'POST', '/api/weights', { date: daysAgoISO(6 - i * 3), weight_kg: kg });
    await api(page, 'POST', '/api/measurements', { date: today, waist_cm: 84, hips_cm: 98, chest_cm: 101, arm_cm: 34, thigh_cm: 57, neck_cm: 38, body_fat_pct: 18 });
    await api<DiaryEntry>(page, 'POST', '/api/diary/entries', { date: today, meal: 'lunch', quantity_g: 180, name: 'Riz complet', per100: per100(350, 7.5, 72, 2.6), origin: 'manual' });
    await api<DiaryEntry>(page, 'POST', '/api/diary/entries', { date: today, meal: 'breakfast', quantity_g: 60, name: 'Flocons d’avoine', per100: per100(370, 13, 59, 7), origin: 'manual' });
    await api(page, 'POST', '/api/diary/water', { date: today, ml: 500 });
    const recipe = await api<Recipe>(page, 'POST', '/api/recipes', {
      name: 'Porridge du matin',
      servings: 2,
      items: [
        { food_id: null, name: 'Flocons d’avoine', quantity_g: 80, per100: per100(370, 13, 59, 7) },
        { food_id: null, name: 'Lait', quantity_g: 300, per100: per100(64, 3.3, 4.8, 3.5) },
      ],
    });
    await api(page, 'POST', '/api/meal-favorites', {
      name: 'Petit-déj habituel',
      meal: 'breakfast',
      items: [{ food_id: null, name: 'Flocons d’avoine', quantity_g: 60, per100: per100(370, 13, 59, 7) }],
    });
    const done = randomUUID();
    const sets = [60, 62.5, 65].map((kg, i) => ({
      id: randomUUID(),
      exercise_id: SQUAT_ID,
      exercise_order: 0,
      set_index: i,
      reps: 8,
      weight_kg: kg,
      rest_s: 120,
      done: true,
      is_warmup: false,
      completed_at: null,
    }));
    const started = new Date(Date.now() - 2 * 86_400_000);
    await api<Workout>(page, 'PUT', `/api/workouts/${done}`, {
      name: 'Jambes',
      status: 'done',
      started_at: started.toISOString(),
      ended_at: new Date(started.getTime() + 3_600_000).toISOString(),
      sets,
    });

    // ── Aujourd'hui ──
    await page.goto('/');
    await expect(page.getByTestId('today-weight')).toHaveText('176,4'); // 80 kg
    await expect(page.getByTestId('water-total')).toHaveText('16,9'); // 500 ml
    await expect(page.getByTestId('water-add-250')).toHaveText('+8,5 fl oz');
    await expectNoMetric(page, 'Aujourd’hui');
    await shot(page, 'p13-imperial-aujourdhui');

    // Eau : l'ajout s'affiche (pas « 0 »), dans le journal aussi.
    await page.getByTestId('water-add-250').click();
    await expect(page.getByTestId('water-total')).toHaveText('25,4');

    // ── Journal, détails ──
    await page.goto('/journal');
    await expect(page.getByTestId('journal-water-total')).toContainText(/25,4\sfl oz/);
    await expect(page.getByTestId('journal-entry').filter({ hasText: 'Riz complet' })).toContainText(/6,3\soz/);
    await expectNoMetric(page, 'Journal');
    await shot(page, 'p13-imperial-journal');
    await page.getByTestId('journal-entry').filter({ hasText: 'Riz complet' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expectNoMetric(page, 'Journal : modification d’une entrée');
    await page.keyboard.press('Escape');
    await page.goto(`/journal/${today}/details`);
    await expectNoMetric(page, 'Détails nutritionnels');

    // ── Ajout d'aliment (saisie manuelle) ──
    await page.goto(`/journal/ajouter?date=${today}&repas=dinner`);
    await expectNoMetric(page, 'Ajout d’aliment');
    await shot(page, 'p13-imperial-ajout');
    // Recherche → feuille de quantité : portion en onces, énergie en kJ ; enregistrée en grammes.
    await page.getByTestId('food-search-input').fill('pomme crue');
    await page.getByTestId('food-result').filter({ hasText: 'Pomme, crue' }).first().click();
    await page.getByTestId('qty-input').fill('5');
    await expect(page.getByTestId('qty-preview-kcal')).toHaveText(/kJ/);
    await expectNoMetric(page, 'Feuille de quantité');
    await shot(page, 'p13-imperial-quantite');
    await page.getByTestId('qty-submit').click();
    await expect
      .poll(async () => {
        const day = (await (await page.request.get(`/api/diary/${today}`)).json()) as { entries: DiaryEntry[] };
        return day.entries.find((e) => e.name.startsWith('Pomme'))?.quantity_g ?? null;
      })
      .toBeCloseTo(141.75, 1); // 5 oz

    // ── Recettes, favoris ──
    await page.goto('/profil/recettes');
    await expectNoMetric(page, 'Recettes');
    await page.goto(`/profil/recettes/${recipe.id}`);
    await expect(page.getByText('Flocons d’avoine').first()).toBeVisible();
    await expectNoMetric(page, 'Éditeur de recette');
    await shot(page, 'p13-imperial-recette');
    await page.goto('/profil/favoris');
    await expectNoMetric(page, 'Repas favoris');

    // ── Progrès (4 onglets), objectifs, profil ──
    for (const tab of ['poids', 'mensurations', 'nutrition', 'records']) {
      await page.goto(`/progres?onglet=${tab}`);
      await page.waitForTimeout(300);
      await expectNoMetric(page, `Progrès : ${tab}`);
    }
    await page.goto('/progres?onglet=mensurations');
    await expect(page.getByText(/in\b/).first()).toBeVisible();
    await shot(page, 'p13-imperial-mensurations');
    await page.goto('/profil/objectifs');
    await expect(page.getByText(/lb/).first()).toBeVisible();
    await expectNoMetric(page, 'Objectifs');
    await shot(page, 'p13-imperial-objectifs');
    await page.goto('/profil');
    await expectNoMetric(page, 'Profil');

    // ── Entraînement : accueil, historique, exercice, matériel, coach ──
    await page.goto('/entrainement');
    await expectNoMetric(page, 'Entraînement');
    await page.goto('/entrainement/historique');
    await expectNoMetric(page, 'Historique');
    await page.goto(`/entrainement/historique/${done}`);
    await expect(page.getByText(/143,5\slb/).first()).toBeVisible(); // 65 kg
    await expectNoMetric(page, 'Détail de séance');
    await page.goto(`/entrainement/exercices/${SQUAT_ID}`);
    await expectNoMetric(page, 'Fiche exercice');
    await shot(page, 'p13-imperial-exercice');
    await page.goto('/profil/materiel');
    await expectNoMetric(page, 'Matériel');
    await shot(page, 'p13-imperial-materiel');
    await page.goto('/entrainement/coach');
    await expectNoMetric(page, 'Coach');

    // ── Séance : saisie en livres, mode salle ──
    await page.goto('/entrainement');
    await page.getByTestId('coach-own-session').click();
    await page.getByTestId('training-start-empty').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    await page.getByTestId('session-add-exercise').click();
    await page.getByTestId('picker-search').fill('squat');
    await expect(page.getByTestId('picker-result').first()).toContainText(SQUAT);
    await page.getByTestId('picker-result').first().click();
    await expect(page.getByTestId('session-exercise').filter({ hasText: SQUAT })).toBeVisible();
    await expectNoMetric(page, 'Séance');
    await shot(page, 'p13-imperial-seance');
    await page.getByTestId('gym-mode-toggle').click();
    const gym = page.getByTestId('gym-mode');
    await expect(gym).toBeVisible();
    await gym.getByTestId('gym-weight').fill('135');
    await gym.getByTestId('gym-reps').fill('8');
    await expectNoMetric(page, 'Mode salle');
    await shot(page, 'p13-imperial-mode-salle');
    await gym.getByTestId('gym-set-done').click();
    await expect
      .poll(async () => {
        const active = (await (await page.request.get('/api/workouts/active')).json()) as Workout | null;
        return active?.sets.find((s) => s.done)?.weight_kg ?? null;
      })
      .toBeCloseTo(61.235, 2); // 135 lb → kg (stockage)
    // Fin de la séance (pas de résumé à vérifier ici) : abandon via l'API.
    const active = (await (await page.request.get('/api/workouts/active')).json()) as Workout;
    const del = await page.request.delete(`/api/workouts/${active.id}`, { headers: CSRF_HEADERS });
    expect(del.status()).toBeLessThan(300);

    // ── Batch cooking : plan, recette, repas prévu ──
    const account = await mainAccount(ACCOUNT);
    execFileSync(tsx, [join(e2eDir, 'scripts/seed-batch-library.ts'), join(serverState().dataDir, 'fitwebapp.db'), account.username], {
      cwd: resolve(e2eDir, '../server'),
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
    const plan = await api<BatchPlanSummary>(page, 'POST', '/api/batch/plans', {
      start_date: today,
      days: 2,
      meals: ['lunch', 'dinner'],
      recipe_count: 2,
      same_dish_lunch_dinner: true,
      max_session_minutes: 240,
      max_recipe_minutes: 240,
      diet: [],
      exclusions: [],
      wishes: [],
      extra_people: 0,
      appliances: ['hob', 'oven'],
      use_library: true,
    });
    await expect
      .poll(async () => ((await (await page.request.get(`/api/batch/plans/${plan.id}`)).json()) as BatchPlanSummary).status, { timeout: 30_000 })
      .toBe('done');
    await page.goto(`/nutrition/batch/${plan.id}`);
    await expect(page.getByTestId('batch-tab-plan')).toBeVisible();
    await expectNoMetric(page, 'Batch : plan');
    await shot(page, 'p13-imperial-batch-plan');
    for (const tab of ['batch-tab-recipes', 'batch-tab-shopping']) {
      const t = page.getByTestId(tab);
      if (await t.count()) {
        await t.click();
        await expectNoMetric(page, `Batch : ${tab}`);
      }
    }
    const library = (await (await page.request.get('/api/batch/library')).json()) as BatchRecipe[];
    await page.goto(`/nutrition/batch/bibliotheque/${library[0]!.id}`);
    await expectNoMetric(page, 'Batch : recette de la bibliothèque');
    await page.goto('/nutrition/batch/nouveau');
    await expectNoMetric(page, 'Batch : nouveau plan');
    await page.goto('/journal');
    await expect(page.getByTestId('planned-slot').first()).toBeVisible();
    await expect(page.getByTestId('planned-slot').first()).toContainText(/oz|lb/);
    await expectNoMetric(page, 'Journal avec repas prévus');

    // Retour en métrique : les unités reviennent.
    await api(page, 'PUT', '/api/account/preferences', { unit_system: 'metric', energy_unit: 'kcal' });
    await page.goto('/');
    await expect(page.getByTestId('water-add-250')).toHaveText('+250 ml');
  });

  test('repas prévu du batch noté dans une prise supplémentaire (custom_1)', async ({ page }) => {
    const today = localISO(new Date());
    const base = [
      { key: 'breakfast', label: null, enabled: true, share: 0.25 },
      { key: 'lunch', label: null, enabled: true, share: 0.35 },
      { key: 'dinner', label: null, enabled: true, share: 0.3 },
      { key: 'snack', label: null, enabled: true, share: 0.1 },
    ];
    await api(page, 'PUT', '/api/account/preferences', { meals: [...base, { key: 'custom_1', label: 'Goûter', enabled: true, share: 0.1 }] });
    try {
      await page.goto('/journal');
      const slot = page.getByTestId('planned-slot').first();
      await expect(slot).toBeVisible();
      await slot.getByTestId('planned-other-meal').click();
      const dialog = page.getByRole('dialog', { name: 'Dans quel repas ?' });
      await expect(dialog.getByTestId('planned-meal-custom_1')).toHaveText('Goûter');
      await shot(page, 'p13-batch-autre-repas');
      await dialog.getByTestId('planned-meal-custom_1').click();
      await expect(dialog).toBeHidden();
      await expect(page.getByText(/ajouté dans « Goûter »/)).toBeVisible();
      const day = (await (await page.request.get(`/api/diary/${today}`)).json()) as { entries: DiaryEntry[] };
      expect(day.entries.some((e) => e.meal === 'custom_1' && e.origin === 'recipe')).toBe(true);
      await expect(page.getByTestId('journal-meal-custom_1').or(page.locator('section', { hasText: 'Goûter' })).first()).toBeVisible();
    } finally {
      await api(page, 'PUT', '/api/account/preferences', { meals: base });
    }
  });
});
