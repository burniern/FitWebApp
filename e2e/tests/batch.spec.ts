import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import type { BatchPlan, BatchRecipe, DiaryDay, PublicConfig } from '../../shared/types';
import { AISLES } from '../../shared/types';
import {
  apiLogin,
  completeOnboardingApi,
  createAccountViaApi,
  localISO,
  login,
  mainAccount,
  newIphoneContext,
  serverState,
} from './helpers';

/**
 * Phase 9 : batch cooking (100 % gratuit, sans IA), parcours complet contre le vrai serveur.
 * Phase 10 : plus de recherche automatique (BATCH_AUTO_SEARCH désactivée par défaut) ni de proxy d'images : le plan est
 * construit avec la seule BIBLIOTHÈQUE personnelle (import par lien) et les photos sont chargées depuis le site
 * d'origine (`image_url` externe, hôtes de la CSP, sans Referer).
 *
 * Aucun accès réseau réel : le serveur E2E est lancé avec `scripts/no-network.mjs` (fetch et DNS bloqués hors boucle
 * locale) et le navigateur n'a le droit qu'à la boucle locale (les photos externes sont interceptées : illustration
 * de repli). La bibliothèque est alimentée à partir de pages de recettes réelles enregistrées
 * (server/test/fixtures/recipes) et analysées par les vraies fonctions de service (scripts/seed-batch-library.ts).
 */
test.describe.configure({ mode: 'serial' });

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tsx = resolve(e2eDir, '../server/node_modules/.bin/tsx');

interface SeededRecipe {
  id: number;
  title: string;
  source_url: string;
  total_minutes: number | null;
}

/** Bibliothèque de l'utilisateur alimentée directement en base (pages réelles enregistrées, sans réseau). */
function seedLibrary(username: string): SeededRecipe[] {
  const out = execFileSync(tsx, [join(e2eDir, 'scripts/seed-batch-library.ts'), join(serverState().dataDir, 'fitwebapp.db'), username], {
    cwd: resolve(e2eDir, '../server'),
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
    encoding: 'utf8',
  });
  return JSON.parse(out) as SeededRecipe[];
}

const today = () => localISO(new Date());
const AISLE_LABEL = new Map(AISLES.map((a) => [a.key, a.label]));

async function dayKcal(page: Page, date: string): Promise<number> {
  const res = await page.request.get(`/api/diary/${date}`);
  expect(res.status()).toBe(200);
  return ((await res.json()) as DiaryDay).totals.kcal;
}

/** Partage indisponible (repli « copier ») et presse-papiers observable. */
async function stubShareAndClipboard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true });
    (window as unknown as { __copied: string | null }).__copied = null;
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (t: string) => {
          (window as unknown as { __copied: string | null }).__copied = t;
        },
      },
    });
  });
}

let planId = 0;
let seeded: SeededRecipe[] = [];

/** Requêtes du navigateur vers l'extérieur (photos des sites) : bloquées et relevées. */
async function blockExternal(page: Page): Promise<string[]> {
  const external: string[] = [];
  await page.context().route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, async (route) => {
    // `referrerpolicy=no-referrer` : le site d'origine ne reçoit jamais l'adresse de la page.
    const referer = (await route.request().allHeaders())['referer'];
    external.push(referer ? `referer:${route.request().url()}` : route.request().url());
    await route.abort();
  });
  return external;
}

test.describe('Batch cooking', () => {
  let external: string[] = [];
  test.beforeEach(async ({ page }) => {
    external = await blockExternal(page);
    await login(page);
  });

  test('Ma cuisine : appareils et ordre des rayons mémorisés', async ({ page }) => {
    await page.goto('/profil/cuisine');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Ma cuisine/);
    // Appareils par défaut : four, plaques, micro-ondes, mixeur ; on ajoute l'autocuiseur.
    await expect(page.getByTestId('kitchen-appliance-hob')).toBeChecked();
    await expect(page.getByTestId('kitchen-appliance-pressure_cooker')).not.toBeChecked();
    await page.getByTestId('kitchen-appliance-pressure_cooker').check({ force: true });
    await expect(page.getByTestId('kitchen-appliance-pressure_cooker')).toBeChecked();
    // « Épicerie » (5e) remonte en tête.
    for (let i = 0; i < 4; i++) await page.getByTestId('kitchen-aisle-up-epicerie').click();
    await expect(page.getByTestId('kitchen-aisle').first()).toContainText('Épicerie');
    await page.getByTestId('kitchen-save').click();
    await expect(page.getByText('Ma cuisine est enregistrée.')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('kitchen-aisle').first()).toContainText('Épicerie');
    await expect(page.getByTestId('kitchen-aisle').nth(1)).toContainText('Fruits et légumes');
    await expect(page.getByTestId('kitchen-appliance-pressure_cooker')).toBeChecked();
  });

  test('nouveau plan (3 jours, dîner + souper, 2 recettes, bibliothèque) → Prêt → Plan, Recettes, Courses, Session', async ({ page, browserName }) => {
    const account = await mainAccount();
    seeded = seedLibrary(account.username);
    expect(seeded.length).toBe(5);
    await stubShareAndClipboard(page);

    await page.goto('/nutrition/batch');
    await page.getByTestId('batch-new').click();
    await expect(page).toHaveURL(/\/nutrition\/batch\/nouveau$/);
    // Noms de repas suisses : Dîner (midi) et Souper (soir) cochés par défaut.
    await expect(page.getByTestId('batch-meal-lunch')).toHaveText(/Dîner/);
    await expect(page.getByTestId('batch-meal-lunch')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('batch-meal-dinner')).toHaveText(/Souper/);
    await expect(page.getByTestId('batch-meal-dinner')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('batch-meal-breakfast')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('batch-start-date')).toHaveValue(today());
    await page.getByTestId('batch-days').selectOption('3');
    await page.getByTestId('batch-recipe-count').selectOption('2');
    // Plus d'interrupteur « Inclure ma bibliothèque » : elle est la seule source.
    await expect(page.getByTestId('batch-use-library')).toHaveCount(0);
    await expect(page.getByTestId('batch-library-notice')).toContainText('5 recettes dans votre bibliothèque');
    // Appareils pré-remplis depuis « Ma cuisine » (autocuiseur ajouté au test précédent).
    await expect(page.getByTestId('batch-appliance-pressure_cooker')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('batch-submit').click();

    // Suivi de la génération (202 → interrogation) jusqu'au plan prêt.
    await expect(page).toHaveURL(/\/nutrition\/batch\/\d+$/);
    planId = Number(/\/(\d+)$/.exec(page.url())![1]);
    await expect(page.getByTestId('batch-tab-plan')).toBeVisible({ timeout: 30_000 });

    const plan = (await (await page.request.get(`/api/batch/plans/${planId}`)).json()) as BatchPlan;
    expect(plan.status).toBe('done');
    expect(plan.request).toMatchObject({ days: 3, meals: ['lunch', 'dinner'], recipe_count: 2, use_library: true });
    expect(plan.recipes).toHaveLength(2);
    // Recettes de la bibliothèque uniquement (aucune recherche sur les sites) ; la blanquette (190 min) est écartée.
    expect(plan.recipes.every((r) => seeded.some((s) => s.id === r.id))).toBe(true);
    expect(plan.recipes.some((r) => r.title === 'Blanquette de veau')).toBe(false);
    expect(plan.sources_used).toEqual([]);
    expect(plan.slots).toHaveLength(6);
    // Photos : URL d'origine https des hôtes autorisés (plus de /api/batch/image/:id).
    const config = (await (await page.request.get('/api/public/config')).json()) as PublicConfig;
    for (const r of plan.recipes.filter((x) => x.image_url)) {
      const u = new URL(r.image_url!);
      expect(u.protocol).toBe('https:');
      expect(
        config.recipe_image_hosts.some((h) => (h.startsWith('*.') ? u.hostname.endsWith(h.slice(1)) : u.hostname === h)),
        u.hostname,
      ).toBe(true);
    }

    // Onglet Plan : 3 jours × (Dîner, Souper), portion, kcal, statut « Prévu ».
    const items = page.getByTestId('batch-plan-item');
    await expect(items).toHaveCount(6);
    await expect(items.nth(0)).toContainText('Dîner');
    await expect(items.nth(1)).toContainText('Souper');
    await expect(items.nth(0)).toContainText(/\d\s?g/);
    await expect(items.nth(0)).toContainText(/kcal/);
    await expect(page.getByTestId('batch-plan-item-status').first()).toHaveText('Prévu');
    await expect(page.getByTestId('batch-sources')).toHaveCount(0);

    // Onglet Recettes : lien source https, ingrédients publiés + correspondance base suisse.
    await page.getByTestId('batch-tab-recipes').click();
    const cards = page.getByTestId('batch-recipe');
    await expect(cards).toHaveCount(2);
    for (let i = 0; i < 2; i++) {
      const card = cards.nth(i);
      const href = await card.getByTestId('batch-recipe-source').getAttribute('href');
      expect(href).toMatch(/^https:\/\//);
      expect(plan.recipes.map((r) => r.source_url)).toContain(href);
      await expect(card.getByTestId('batch-recipe-source')).toHaveAttribute('rel', /noopener/);
      await expect(card.getByRole('heading', { name: 'Ingrédients (tels que publiés)' })).toBeVisible();
      await expect(card.getByText('→').first()).toBeVisible();
      await expect(card.getByTestId('batch-recipe-portion')).toBeVisible();
    }
    // Photo chargée depuis le site d'origine, sans Referer ; bloquée ici (aucun réseau) → illustration de repli.
    const imageUrl = plan.recipes[0]!.image_url;
    if (imageUrl) {
      // Requêtes émises par le service worker : interceptées par Playwright sous Chromium seulement.
      if (browserName === 'chromium') await expect.poll(() => external.includes(imageUrl)).toBe(true);
      await expect(
        cards
          .first()
          .getByTestId('batch-recipe-noimage')
          .or(cards.first().locator(`img[src="${imageUrl}"][referrerpolicy="no-referrer"]`)),
      ).toBeVisible();
    }
    expect(external.filter((u) => u.startsWith('referer:'))).toEqual([]);
    const first = plan.recipes[0]!;
    await expect(cards.first()).toContainText(first.ingredients[0]!.original);
    const linked = first.ingredients.find((x) => x.food_name)!;
    await expect(cards.first()).toContainText(linked.food_name!);

    // Onglet Courses : rayons dans l'ordre de « Ma cuisine » (Épicerie d'abord), cocher, partager → copie.
    await page.getByTestId('batch-tab-shopping').click();
    const headings = page.locator('section[aria-labelledby^="aisle-"] h2');
    await expect(headings.first()).toHaveText(/Épicerie/i);
    const kitchen = (await (await page.request.get('/api/batch/kitchen')).json()) as { aisle_order: string[] };
    const present = new Set(plan.shopping.map((s) => s.aisle));
    const expected = kitchen.aisle_order.filter((a) => present.has(a as never)).map((a) => AISLE_LABEL.get(a as never)!);
    expect((await headings.allTextContents()).map((t) => t.trim().toLowerCase())).toEqual(expected.map((t) => t.toLowerCase()));

    const total = plan.shopping.length;
    await expect(page.getByTestId('shopping-remaining')).toContainText(`${total} articles restants`);
    await page.getByTestId('shopping-item').first().locator('label').click();
    await expect(page.getByTestId('shopping-remaining')).toContainText(`${total - 1} article`);
    await expect.poll(async () => ((await (await page.request.get(`/api/batch/plans/${planId}`)).json()) as BatchPlan).shopping.filter((s) => s.checked).length).toBe(1);

    await page.getByTestId('shopping-share').click();
    await expect(page.getByText('Liste copiée dans le presse-papiers.')).toBeVisible();
    const copied = await page.evaluate(() => (window as unknown as { __copied: string | null }).__copied);
    expect(copied).toContain('Liste des courses');
    expect(copied).toContain('Épicerie');
    expect(copied).not.toMatch(/\b(oz|lb|cups?)\b/);

    // L'état coché survit au rechargement (persisté côté serveur).
    await page.reload();
    await expect(page.getByTestId('shopping-remaining')).toContainText(`${total - 1} article`);

    // Onglet Session : ordre de préparation par règles.
    await page.getByTestId('batch-tab-session').click();
    await expect(page.getByTestId('batch-session-steps').locator('li').first()).toBeVisible();
    expect(await page.getByTestId('batch-session-steps').locator('li').count()).toBe(plan.session_steps.length);

    // Liste des plans : « Prêt ».
    await page.goto('/nutrition/batch');
    await expect(page.getByTestId('batch-plan-row').first()).toContainText('Prêt');
  });

  test('journal : créneau « Prévu » au Dîner → « J’ai mangé ça » → kcal du jour → plan « Ajouté »', async ({ page }) => {
    expect(planId).toBeGreaterThan(0);
    const plan = (await (await page.request.get(`/api/batch/plans/${planId}`)).json()) as BatchPlan;
    const slot = plan.slots.find((s) => s.date === today() && s.meal === 'lunch')!;
    expect(slot.status).toBe('planned');
    const before = await dayKcal(page, today());

    await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Journal' }).click();
    await expect(page).toHaveURL(/\/journal$/);
    const lunch = page.getByTestId('journal-meal-lunch');
    await expect(lunch.getByRole('heading', { name: 'Dîner' })).toBeVisible();
    const planned = lunch.getByTestId('planned-slot');
    await expect(planned).toHaveCount(1);
    await expect(planned).toContainText('Prévu');
    await expect(planned).toContainText(slot.recipe_title);
    await expect(page.getByTestId('journal-meal-dinner').getByTestId('planned-slot')).toHaveCount(1);

    await planned.getByTestId('planned-log').click();
    await expect(page.getByText(`« ${slot.recipe_title} » ajouté au dîner.`)).toBeVisible();
    await expect(lunch.getByTestId('planned-slot')).toHaveCount(0);
    await expect(lunch.getByTestId('journal-entry').filter({ hasText: slot.recipe_title })).toBeVisible();
    await expect.poll(() => dayKcal(page, today())).toBeCloseTo(before + slot.nutrition.kcal, 0);

    // Le plan affiche « Ajouté » pour ce créneau.
    await page.goto(`/nutrition/batch/${planId}`);
    await expect(page.getByTestId('batch-plan-item-status').first()).toHaveText('Ajouté');
    await expect(page.getByTestId('batch-plan-item-status').nth(1)).toHaveText('Prévu');
  });

  test('bibliothèque : recettes importées ; import par lien d’un site non autorisé ou injoignable → message', async ({ page }) => {
    await page.goto('/nutrition/batch/bibliotheque');
    await expect(page.getByTestId('library-item')).toHaveCount(seeded.length);
    await page.getByTestId('library-url').fill('https://www.example.com/recettes/chili');
    await page.getByTestId('library-import').click();
    await expect(page.getByTestId('library-error')).toContainText('Ce site n’est pas pris en charge');
    await expect(page.getByTestId('library-error')).toContainText('Marmiton');

    // Domaine non autorisé contourné côté client : le serveur refuse aussi (400, liste des sites).
    const res = await page.request.post('/api/batch/library', {
      headers: { 'X-FW-Requested-With': 'fitwebapp' },
      data: { url: 'https://marmiton.org.evil.example/recette' },
    });
    expect(res.status()).toBe(400);

    // Site autorisé mais injoignable (aucun réseau pendant les E2E) : message clair, rien d'importé.
    await page.getByTestId('library-url').fill('https://www.marmiton.org/recettes/recette_test_1.aspx');
    await page.getByTestId('library-import').click();
    await expect(page.getByTestId('library-error')).toContainText(/introuvable|injoignable/);
    await expect(page.getByTestId('library-item')).toHaveCount(seeded.length);
  });

  test('isolation : un second utilisateur ne voit ni le plan ni la bibliothèque', async ({ browser }) => {
    expect(planId).toBeGreaterThan(0);
    const other = await createAccountViaApi({ prefix: 'batch-b', displayName: 'Autre cuisinier' });
    const context = await newIphoneContext(browser);
    const page = await context.newPage();
    try {
      await apiLogin(page.request, other);
      await completeOnboardingApi(page.request);
      expect(await (await page.request.get('/api/batch/plans')).json()).toEqual([]);
      expect(await (await page.request.get('/api/batch/library')).json()).toEqual([]);
      expect((await page.request.get(`/api/batch/plans/${planId}`)).status()).toBe(404);
      // Le proxy d'images n'existe plus (phase 10) : 404 pour tout le monde.
      expect((await page.request.get(`/api/batch/image/${seeded[0]!.id}`)).status()).toBe(404);
      expect(await (await page.request.get(`/api/batch/slots?date=${today()}`)).json()).toEqual([]);

      await page.goto('/nutrition/batch');
      await expect(page.getByTestId('batch-new')).toBeVisible();
      await expect(page.getByTestId('batch-plan-row')).toHaveCount(0);
      await page.goto(`/nutrition/batch/${planId}`);
      await expect(page.getByText(/introuvable/i).first()).toBeVisible();
      await page.goto('/nutrition/batch/bibliotheque');
      await expect(page.getByTestId('library-url')).toBeVisible();
      await expect(page.getByTestId('library-item')).toHaveCount(0);
      const lib = (await (await page.request.get('/api/batch/library')).json()) as BatchRecipe[];
      expect(lib).toEqual([]);
    } finally {
      await context.close();
    }
  });
});
