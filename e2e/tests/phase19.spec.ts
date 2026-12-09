import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, daysAgoISO, localISO } from './helpers';

/**
 * Phase 19 « Nutrition + » (iPhone) : copie d'un repas puis « Comme hier », bilan de la semaine, jeûne 16:8 avec
 * rechargement (minuteur conservé), recherche d'un plat Ciqual. Chaque scénario a son propre compte.
 * Captures iPhone et PC (deviceScaleFactor 2, fenêtre visible) si P19_SCREENS_DIR est défini.
 */
const DIR = process.env.P19_SCREENS_DIR ?? null;
const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const P100 = { kcal: 380, protein_g: 11, carbs_g: 62, fat_g: 7, fiber_g: 8, sugars_g: 12, sat_fat_g: 1.2, salt_g: 0.1 };

async function ok(res: { status(): number; text(): Promise<string> }): Promise<void> {
  expect(res.status(), await res.text()).toBeLessThanOrEqual(299);
}

/** Nouveau compte connecté, profil configuré, thème clair ; renvoie le cookie de session. */
async function newAccountCookie(browser: Browser, prefix: string): Promise<string> {
  const account = await createAccountViaApi({ prefix });
  const ctx = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(ctx.request, account);
  await completeOnboardingApi(ctx.request);
  await ok(await ctx.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { theme: 'light', comfort: false, locale: 'fr', region: 'CH' } }));
  const cookie = (await ctx.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  await ctx.close();
  return cookie;
}

async function openAs(browser: Browser, cookie: string, device: BrowserContextOptions = IPHONE): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  return ctx.newPage();
}

async function snap(page: Page, name: string): Promise<void> {
  if (!DIR) return;
  mkdirSync(DIR, { recursive: true });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  for (const b of await page.getByTestId('toast-dismiss').all()) await b.click().catch(() => undefined);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(DIR, `${name}.png`) });
}

async function addEntry(page: Page, date: string, meal: string, name: string, quantity: number): Promise<void> {
  await ok(
    await page.request.post('/api/diary/entries', {
      headers: CSRF_HEADERS,
      data: { date, meal, quantity_g: quantity, name, per100: P100, origin: 'manual' },
    }),
  );
}

test.describe('Phase 19 — Nutrition +', () => {
  test.setTimeout(90_000);

  test('copier un repas vers aujourd’hui, puis « Comme hier » sur un repas vide', async ({ browser }) => {
    const cookie = await newAccountCookie(browser, 'copie');
    const page = await openAs(browser, cookie);
    const today = localISO(new Date());
    const yesterday = daysAgoISO(1);
    await addEntry(page, yesterday, 'breakfast', 'Flocons d’avoine', 60);
    await addEntry(page, yesterday, 'breakfast', 'Lait demi-écrémé', 200);
    await addEntry(page, yesterday, 'lunch', 'Salade de lentilles', 250);
    await ok(await page.request.post('/api/diary/water', { headers: CSRF_HEADERS, data: { date: yesterday, ml: 500 } }));

    // 1. Copier le petit-déjeuner d'hier vers aujourd'hui (menu du repas).
    await page.goto(`/journal?date=${yesterday}`);
    await page.getByTestId('journal-menu-breakfast').click();
    await page.getByTestId('meal-copy').click();
    await expect(page.getByTestId('meal-copy-date')).toHaveAttribute('max', /\d{4}-\d{2}-\d{2}/);
    await page.getByTestId('meal-copy-date').fill(today);
    await snap(page, '01-copier-repas-iphone');
    await page.getByTestId('meal-copy-submit').click();
    await expect(page.getByText(/2 aliments copiés/)).toBeVisible();
    // Rejouer la copie ne duplique rien (idempotence serveur).
    await page.getByTestId('journal-menu-breakfast').click();
    await page.getByTestId('meal-copy').click();
    await page.getByTestId('meal-copy-date').fill(today);
    await page.getByTestId('meal-copy-submit').click();
    await expect(page.getByText('Déjà copié : rien n’a été dupliqué.')).toBeVisible();

    // 2. Aujourd'hui : petit-déjeuner copié (sans l'eau), « Comme hier » proposé pour le dîner (midi) vide.
    await page.goto('/journal');
    await expect(page.getByTestId('journal-meal-breakfast').getByTestId('journal-entry')).toHaveCount(2);
    await expect(page.getByTestId('journal-water-total')).toContainText(/^0/);
    const like = page.getByTestId('journal-shortcut-previous-lunch');
    await expect(like).toHaveText('Comme hier');
    await snap(page, '02-comme-hier-iphone');
    await like.click();
    await expect(page.getByTestId('shortcut-sheet')).toContainText('Salade de lentilles');
    await snap(page, '03-comme-hier-confirmation-iphone');
    await page.getByTestId('shortcut-confirm').click();
    await expect(page.getByTestId('journal-meal-lunch').getByTestId('journal-entry')).toContainText('Salade de lentilles');
    await expect(page.getByTestId('journal-shortcuts-lunch')).toHaveCount(0);

    if (DIR) {
      const pc = await openAs(browser, cookie, PC);
      // Demain : le dîner (midi) est vide et celui de la veille (aujourd'hui) est noté.
      await pc.goto(`/journal?date=${localISO(new Date(Date.now() + 86_400_000))}`);
      await expect(pc.getByTestId('journal-shortcut-previous-lunch')).toBeVisible();
      await snap(pc, '04-comme-hier-pc');
      await pc.getByTestId('journal-copy-day').click();
      await snap(pc, '05-copier-journee-pc');
      await pc.context().close();
    }
    await page.context().close();
  });

  test('bilan de la semaine : moyennes, régularité, constats, navigation', async ({ browser }) => {
    const cookie = await newAccountCookie(browser, 'bilan');
    const page = await openAs(browser, cookie);
    // Semaine précédente complète : 5 jours notés, eau, deux pesées (semaine précédente et celle d'avant).
    const now = new Date();
    const dow = (now.getDay() + 6) % 7; // 0 = lundi
    const monday = daysAgoISO(dow + 7);
    const mondayDate = new Date(`${monday}T12:00:00`);
    const day = (i: number) => localISO(new Date(mondayDate.getTime() + i * 86_400_000));
    for (let i = 0; i < 5; i++) {
      await addEntry(page, day(i), 'lunch', 'Repas équilibré', 450);
      await ok(await page.request.post('/api/diary/water', { headers: CSRF_HEADERS, data: { date: day(i), ml: 1500 } }));
    }
    await ok(await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: day(-5), weight_kg: 71.2 } }));
    await ok(await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: day(2), weight_kg: 70.6 } }));

    await page.goto('/progres');
    await page.getByTestId('progress-tab-bilan').click();
    await expect(page).toHaveURL(/onglet=bilan/);
    await expect(page.getByTestId('review-logged')).toHaveText('5 / 7 jours notés');
    await expect(page.getByTestId('review-insights')).toBeVisible();
    const insights = await page.getByTestId('review-insights').locator('li').count();
    expect(insights).toBeGreaterThanOrEqual(2);
    expect(insights).toBeLessThanOrEqual(3);
    await expect(page.getByTestId('review-avg-kcal')).toContainText(/1\D?710/);
    await expect(page.getByTestId('review-weight')).toContainText('70,6');
    await snap(page, '06-bilan-iphone');
    // Semaine suivante = semaine en cours ; plus de semaine suivante ensuite.
    await page.getByTestId('review-next').click();
    await expect(page.getByTestId('review-week')).toHaveText('Cette semaine');
    await expect(page.getByTestId('review-next')).toBeDisabled();
    await page.getByTestId('review-prev').click();
    await expect(page.getByTestId('review-logged')).toHaveText('5 / 7 jours notés');

    if (DIR) {
      const pc = await openAs(browser, cookie, PC);
      await pc.goto(`/progres?onglet=bilan&semaine=${monday}`);
      await expect(pc.getByTestId('review-logged')).toBeVisible();
      await snap(pc, '07-bilan-pc');
      await pc.context().close();
    }
    await page.context().close();
  });

  test('jeûne 16:8 : activé dans les préférences, démarré, conservé au rechargement, terminé', async ({ browser }) => {
    const cookie = await newAccountCookie(browser, 'jeune');
    const page = await openAs(browser, cookie);
    // Masqué par défaut.
    await page.goto('/');
    await expect(page.getByTestId('today-fasting')).toHaveCount(0);
    await page.goto('/profil/preferences');
    await page.getByTestId('pref-fasting').click();
    await expect(page.getByTestId('pref-fasting')).toHaveAttribute('aria-checked', 'true');

    await page.goto('/jeune');
    await expect(page.getByTestId('fasting-warning')).toContainText('médecin');
    await page.getByTestId('fasting-preset-16:8').click();
    await snap(page, '08-jeune-depart-iphone');
    await page.getByTestId('fasting-start').click();
    await expect(page.getByTestId('fasting-active')).toBeVisible();
    await expect(page.getByTestId('fasting-elapsed')).toHaveText(/^00:00:\d\d$/);
    await expect.poll(async () => ((await (await page.request.get('/api/fasts')).json()) as { active: unknown }).active).not.toBeNull();

    // Rechargement : le minuteur continue (stockage local + serveur).
    await page.waitForTimeout(2_000);
    await page.reload();
    await expect(page.getByTestId('fasting-active')).toBeVisible();
    await expect(page.getByTestId('fasting-elapsed')).not.toHaveText('00:00:00');
    const startedText = await page.getByTestId('fasting-started').textContent();
    expect(startedText).toMatch(/\d{1,2}:\d{2}/);
    await snap(page, '09-jeune-en-cours-iphone');

    // Hors ligne : rechargé depuis le cache, le minuteur reste affiché.
    await page.context().setOffline(true);
    await page.reload().catch(() => undefined);
    await expect(page.getByTestId('fasting-elapsed')).toBeVisible();
    await page.context().setOffline(false);
    await page.reload();

    // Carte de l'écran Aujourd'hui.
    await page.goto('/');
    await expect(page.getByTestId('today-fasting')).toContainText('Jeûne en cours');

    if (DIR) {
      const pc = await openAs(browser, cookie, PC);
      await pc.goto('/jeune');
      await expect(pc.getByTestId('fasting-active')).toBeVisible();
      await snap(pc, '10-jeune-pc');
      await pc.context().close();
    }

    await page.goto('/jeune');
    await page.getByTestId('fasting-end').click();
    await expect(page.getByTestId('fasting-start-card')).toBeVisible();
    await expect(page.getByTestId('fasting-history').locator('li')).toHaveCount(1);
    await expect(page.getByTestId('fasting-history')).toContainText('Arrêté avant');
    await page.context().close();
  });

  test('plat Ciqual : « quiche lorraine » dans Restaurant / plats, source citée, ajout au journal', async ({ browser }) => {
    const cookie = await newAccountCookie(browser, 'plats');
    const page = await openAs(browser, cookie);
    await page.goto(`/journal/ajouter?date=${localISO(new Date())}&repas=lunch`);
    await page.getByTestId('search-scope-dishes').click();
    await expect(page.getByTestId('food-result').first()).toBeVisible();
    await page.getByTestId('food-search-input').fill('quiche lorraine');
    // Plats de la base suisse (« Plats ») et de Ciqual mêlés ; la ligne Ciqual porte sa source.
    const quiche = page.getByTestId('food-result').filter({ hasText: 'Quiche lorraine, préemballée' }).first();
    await expect(quiche).toBeVisible();
    await expect(quiche).toContainText('Ciqual');
    await snap(page, '11-plats-recherche-iphone');
    await quiche.click();
    await expect(page.getByTestId('qty-source-note')).toContainText('Ciqual 2025 (ANSES)');
    await expect(page.getByTestId('qty-input')).toHaveValue('100');
    await snap(page, '12-plat-fiche-iphone');
    await page.getByTestId('qty-input').fill('180');
    await page.getByTestId('qty-submit').click();
    await expect(page).toHaveURL(/\/journal/);
    await expect(page.getByTestId('journal-meal-lunch').getByTestId('journal-entry')).toContainText('Quiche lorraine');

    // Recherche générale : « hachis parmentier » trouvé aussi hors filtre.
    const res = await page.request.get('/api/foods/search?q=hachis%20parmentier');
    const body = (await res.json()) as { items: Array<{ source: string; name: string }> };
    expect(body.items.some((f) => f.source === 'ciqual' && /Hachis parmentier/.test(f.name))).toBe(true);

    if (DIR) {
      const pc = await openAs(browser, cookie, PC);
      await pc.goto(`/journal/ajouter?date=${localISO(new Date())}&repas=dinner`);
      await pc.getByTestId('search-scope-dishes').click();
      await pc.getByTestId('food-search-input').fill('soupe');
      await expect(pc.getByTestId('food-result').first()).toBeVisible();
      await snap(pc, '13-plats-pc');
      await pc.context().close();
    }
    await page.context().close();
  });
});
