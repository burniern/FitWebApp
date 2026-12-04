import { expect, test, type Page } from '@playwright/test';
import type { DiaryDay } from '../../shared/types';
import { CSRF_HEADERS, daysAgoISO, digitsOnly, localISO, login } from './helpers';

/**
 * Phase 3 : journal alimentaire, ajout d'aliments, eau, recettes, tableau de bord.
 * Le serveur E2E n'a accès à aucun service externe : pas de clé Anthropic, Open Food Facts pointé
 * vers une adresse injoignable (voir scripts/start-server.mjs). Chaque test travaille sur sa propre
 * date (sauf ceux qui passent par le tableau de bord, qui comparent avant / après).
 */
test.describe.configure({ mode: 'serial' });

const today = () => localISO(new Date());

async function dayKcal(page: Page, date: string): Promise<number> {
  const res = await page.request.get(`/api/diary/${date}`);
  expect(res.status()).toBe(200);
  return Math.round(((await res.json()) as DiaryDay).totals.kcal);
}

async function dayWater(page: Page, date: string): Promise<number> {
  return Math.round(((await (await page.request.get(`/api/diary/${date}`)).json()) as DiaryDay).totals.water_ml);
}

const number = (page: Page, testId: string) =>
  page
    .getByTestId(testId)
    .first()
    .textContent()
    .then((t) => Number(digitsOnly(t).replace(/[^\d]/g, '')));

test.describe('Nutrition', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
  });

  test('recherche « pomme crue » (base suisse) → 150 g → dîner (midi) : kcal du jour mises à jour', async ({ page }) => {
    const date = today();
    const before = await dayKcal(page, date);

    await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: 'Journal' }).click();
    await expect(page).toHaveURL(/\/journal$/);
    await page.getByTestId('journal-add-lunch').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/Ajouter au dîner/);
    // Sans clé Anthropic, l'onglet Photo est masqué.
    await expect(page.getByTestId('add-tab-search')).toBeVisible();
    await expect(page.getByTestId('add-tab-photo')).toHaveCount(0);

    await page.getByTestId('food-search-input').fill('pomme crue');
    // Open Food Facts injoignable : résultats locaux et bandeau d'information.
    await expect(page.getByTestId('search-offline')).toBeVisible();
    const apple = page.getByTestId('food-result').filter({ hasText: 'Pomme, crue' }).first();
    await expect(apple).toBeVisible();
    await expect(apple).toContainText('Suisse');
    await apple.click();

    await page.getByTestId('qty-input').fill('150');
    await expect(page.getByTestId('qty-preview-kcal')).toHaveText(/78\skcal/);
    await page.getByTestId('qty-submit').click();

    // Retour au journal, entrée visible, totaux mis à jour (52 kcal/100 g × 150 g = 78 kcal).
    await expect(page).toHaveURL(/\/journal$/);
    await expect(page.getByText('« Pomme, crue » ajouté au dîner.')).toBeVisible();
    const lunch = page.getByTestId('journal-meal-lunch');
    await expect(lunch.getByTestId('journal-entry').filter({ hasText: 'Pomme, crue' })).toContainText('150 g');
    await expect(page.getByTestId('journal-day-kcal')).toHaveText(new RegExp(`^${before + 78}`));
    expect(await number(page, 'journal-meal-total-lunch')).toBeGreaterThanOrEqual(78);

    // Tableau de bord.
    await page.getByRole('navigation', { name: 'Navigation principale' }).getByRole('link', { name: /^Aujourd/ }).click();
    await expect.poll(() => number(page, 'dash-kcal-consumed')).toBe(before + 78);
    await expect.poll(() => number(page, 'dash-kcal-remaining')).toBe(2210 - (before + 78));
  });

  test('ajout manuel (valeurs pour la quantité) sur un autre jour', async ({ page }) => {
    const date = daysAgoISO(3);
    await page.goto(`/journal/ajouter?date=${date}&repas=dinner`);
    await page.getByTestId('add-tab-manual').click();
    await page.getByTestId('manual-submit').click();
    await expect(page.getByText(/nom/i).first()).toBeVisible();

    await page.getByTestId('manual-name').fill('Gâteau maison');
    await page.getByTestId('manual-qty').fill('120');
    await page.getByTestId('manual-kcal').fill('400');
    await page.getByTestId('manual-protein').fill('6');
    await page.getByTestId('manual-carbs').fill('50');
    await page.getByTestId('manual-fat').fill('18');
    await page.getByTestId('manual-submit').click();

    await expect(page).toHaveURL(new RegExp(`/journal\\?date=${date}$`));
    const dinner = page.getByTestId('journal-meal-dinner');
    await expect(dinner.getByTestId('journal-entry')).toHaveCount(1);
    await expect(dinner.getByTestId('journal-entry')).toContainText('Gâteau maison');
    await expect(dinner.getByTestId('journal-entry')).toContainText('120 g');
    await expect(dinner.getByTestId('journal-entry')).toContainText(/400\skcal/);
    await expect(page.getByTestId('journal-day-kcal')).toHaveText(/^400/);
    expect(await dayKcal(page, date)).toBe(400);
  });

  test('eau : +250 ml depuis le tableau de bord, repris dans le journal', async ({ page }) => {
    const date = today();
    const before = await dayWater(page, date);
    await expect.poll(() => number(page, 'water-total')).toBe(before);
    await page.getByTestId('water-add-250').click();
    await expect.poll(() => number(page, 'water-total')).toBe(before + 250);
    await expect(page.getByText('250 ml d’eau ajoutés.')).toBeVisible();
    await expect.poll(() => dayWater(page, date)).toBe(before + 250);

    await page.goto('/journal');
    // « 250 ml / 2 750 ml » : valeur avant la barre oblique.
    await expect
      .poll(async () => Number(digitsOnly((await page.getByTestId('journal-water-total').textContent())?.split('/')[0] ?? '').replace(/[^\d]/g, '')))
      .toBe(before + 250);
  });

  test('modification de la quantité puis suppression d’une entrée', async ({ page }) => {
    const date = daysAgoISO(4);
    const created = await page.request.post('/api/diary/entries', {
      headers: CSRF_HEADERS,
      data: {
        date,
        meal: 'breakfast',
        quantity_g: 100,
        name: 'Muesli test',
        per100: { kcal: 200, protein_g: 10, carbs_g: 30, fat_g: 5 },
        origin: 'manual',
      },
    });
    expect(created.status()).toBe(201);

    await page.goto(`/journal?date=${date}`);
    await expect(page.getByTestId('journal-day-kcal')).toHaveText(/^200/);
    await page.getByTestId('journal-entry').filter({ hasText: 'Muesli test' }).click();
    await page.getByTestId('entry-qty').fill('150');
    await expect(page.getByTestId('entry-preview-kcal')).toHaveText(/300\skcal/);
    await page.getByTestId('entry-save').click();
    await expect(page.getByTestId('journal-entry').filter({ hasText: 'Muesli test' })).toContainText('150 g');
    await expect(page.getByTestId('journal-day-kcal')).toHaveText(/^300/);
    expect(await dayKcal(page, date)).toBe(300);

    await page.getByTestId('journal-entry').filter({ hasText: 'Muesli test' }).click();
    await page.getByTestId('entry-delete').click();
    await expect(page.getByTestId('journal-entry')).toHaveCount(0);
    await expect(page.getByTestId('journal-day-kcal')).toHaveText(/^0/);
    expect(await dayKcal(page, date)).toBe(0);
  });

  test('recette : création (2 portions) puis ajout d’une portion au journal', async ({ page }) => {
    await page.goto('/profil/recettes');
    await page.getByTestId('recipe-new').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Nouvelle recette' })).toBeVisible();
    await page.getByTestId('recipe-name').fill('Compote E2E');
    await page.getByTestId('recipe-servings').fill('2');
    await page.getByTestId('recipe-ingredient-search').fill('pomme crue');
    await page.getByTestId('recipe-ingredient-result').filter({ hasText: 'Pomme, crue' }).first().click();
    await page.getByTestId('recipe-ingredient-qty').fill('300');
    // 300 g de pomme (52 kcal/100 g) = 156 kcal ; 2 portions de 150 g → 78 kcal par portion.
    await expect(page.getByTestId('recipe-total-g')).toHaveText(/300/);
    await expect(page.getByTestId('recipe-serving-kcal')).toHaveText(/78/);
    await page.getByTestId('recipe-save').click();
    await expect(page.getByTestId('recipe-item').filter({ hasText: 'Compote E2E' })).toBeVisible();

    const date = daysAgoISO(5);
    await page.goto(`/journal/ajouter?date=${date}&repas=snack`);
    await page.getByTestId('add-tab-favorites').click();
    await page.getByTestId('recipe-row').filter({ hasText: 'Compote E2E' }).click();
    // L'écran de quantité s'ouvre sur 1 portion (150 g).
    await expect(page.getByTestId('qty-input')).toHaveValue('150');
    await expect(page.getByTestId('qty-preview-kcal')).toHaveText(/78\skcal/);
    await page.getByTestId('qty-submit').click();

    await expect(page).toHaveURL(new RegExp(`/journal\\?date=${date}$`));
    await expect(page.getByTestId('journal-meal-snack').getByTestId('journal-entry')).toContainText('Compote E2E');
    expect(await dayKcal(page, date)).toBe(78);
  });

  test('code-barres saisi à la main, Open Food Facts injoignable → message, puis création de l’aliment', async ({
    page,
  }) => {
    const date = daysAgoISO(6);
    await page.goto(`/journal/ajouter?date=${date}&repas=breakfast`);
    await page.getByTestId('add-tab-scan').click();
    await page.getByTestId('barcode-manual-input').fill('123');
    await page.getByTestId('barcode-manual-submit').click();
    await expect(page.getByText('Code-barres incorrect : il faut 8 à 14 chiffres.')).toBeVisible();

    await page.getByTestId('barcode-manual-input').fill('7610000000001');
    await page.getByTestId('barcode-manual-submit').click();
    const error = page.getByTestId('scan-error');
    await expect(error).toContainText('Open Food Facts ne répond pas pour le moment.');

    await page.getByTestId('scan-error-create').click();
    await expect(page.getByTestId('add-tab-manual')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByText('7610000000001')).toBeVisible();
    await page.getByTestId('manual-name').fill('Barre céréales E2E');
    await page.getByTestId('manual-qty').fill('25');
    await page.getByTestId('manual-basis-per100').click();
    await page.getByTestId('manual-kcal').fill('400');
    await page.getByTestId('manual-protein').fill('8');
    await page.getByTestId('manual-carbs').fill('60');
    await page.getByTestId('manual-fat').fill('12');
    await page.getByTestId('manual-submit').click();
    await expect(page).toHaveURL(new RegExp(`/journal\\?date=${date}$`));
    expect(await dayKcal(page, date)).toBe(100);

    // L'aliment personnel est désormais reconnu par son code-barres, même sans Open Food Facts.
    await page.goto(`/journal/ajouter?date=${date}&repas=breakfast`);
    await page.getByTestId('add-tab-scan').click();
    // WebKit (CI) : l'initialisation de la caméra (absente) peut se terminer après la saisie ;
    // on attend que le champ soit stable et que le serveur ait répondu avant de vérifier la fenêtre.
    const input = page.getByTestId('barcode-manual-input');
    await expect(input).toBeEditable();
    await input.fill('7610000000001');
    await expect(input).toHaveValue('7610000000001');
    const lookup = page.waitForResponse((r) => r.url().includes('/api/foods/barcode/7610000000001'));
    await page.getByTestId('barcode-manual-submit').click();
    expect((await lookup).status()).toBe(200);
    await expect(page.getByRole('dialog')).toContainText('Barre céréales E2E', { timeout: 15_000 });
    await expect(page.getByTestId('qty-input')).toBeVisible();
  });

  test('analyse photo : onglet masqué sans clé API Anthropic', async ({ page }) => {
    const health = await (await page.request.get('/api/health')).json();
    expect(health.aiEnabled).toBe(false);
    await page.goto('/journal/ajouter');
    await expect(page.getByRole('tablist', { name: 'Façon d’ajouter' }).getByRole('tab')).toHaveCount(4);
    await expect(page.getByTestId('add-tab-photo')).toHaveCount(0);
  });
});
