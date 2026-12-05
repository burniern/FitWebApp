import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { baseUrl, CSRF_HEADERS, localISO, login } from './helpers';

/**
 * Captures finales de la phase 14 (relecture) : pour l'allemand, l'italien et l'anglais, Aujourd'hui (iPhone),
 * recherche d'aliment dans la langue, séance en cours, fiche exercice (iPhone) et Aujourd'hui (PC) ; plus, si
 * P14_FINAL_MAIL est défini, le rendu HTML d'un e-mail. deviceScaleFactor 2, fenêtre visible. Exécutée seulement si
 * P14_FINAL_DIR est défini (hors CI).
 */
const DIR = process.env.P14_FINAL_DIR ?? null;
const MAIL = process.env.P14_FINAL_MAIL ?? null;
const KEY = 'p14final';

test.skip(!DIR, 'Captures uniquement avec P14_FINAL_DIR.');
test.setTimeout(600_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

const LANGS = [
  { locale: 'de', browser: 'de-CH', query: 'Apfel' },
  { locale: 'it', browser: 'it-CH', query: 'mela' },
  { locale: 'en', browser: 'en-GB', query: 'apple' },
] as const;

async function put(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.put(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
}

async function open(browser: Browser, device: BrowserContextOptions, lang: (typeof LANGS)[number]): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'dark', locale: lang.browser, timezoneId: 'Europe/Zurich' });
  const page = await ctx.newPage();
  await login(page, { account: KEY });
  await put(page, '/api/account/preferences', { locale: lang.locale, region: 'CH', unit_system: 'metric', energy_unit: 'kcal', theme: 'dark', comfort: false });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', lang.locale);
  return page;
}

async function close(page: Page): Promise<void> {
  const active = await page.request.get('/api/workouts/active');
  if (active.status() === 200) {
    const s = (await active.json()) as { id: string } | null;
    if (s) await page.request.delete(`/api/workouts/${s.id}`, { headers: CSRF_HEADERS });
  }
  await put(page, '/api/account/preferences', { locale: 'fr', region: 'CH' });
  await page.context().close();
}

test('captures finales phase 14 (de, it, en)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  let seeded = false;
  for (const lang of LANGS) {
    const page = await open(browser, IPHONE, lang);
    if (!seeded) {
      // Journée réaliste (aliments du catalogue suisse cherchés en français, affichés dans la langue).
      const today = localISO(new Date());
      for (const [q, meal, grams] of [['pomme crue', 'snack', 150], ['flocons d’avoine', 'breakfast', 60], ['riz complet', 'lunch', 180]] as const) {
        const items = (await (await page.request.get(`/api/foods/search?q=${encodeURIComponent(q)}&limit=1`)).json()) as { items: Array<{ id: number }> };
        if (items.items[0]) {
          const res = await page.request.post('/api/diary/entries', { data: { date: today, meal, food_id: items.items[0].id, quantity_g: grams, origin: 'search' }, headers: CSRF_HEADERS });
          expect(res.status(), await res.text()).toBeLessThan(300);
        }
      }
      await page.request.post('/api/diary/water', { data: { date: today, ml: 1250 }, headers: CSRF_HEADERS });
      seeded = true;
    }
    const L = lang.locale;
    await page.goto('/');
    await snap(page, `${L}-1-iphone-aujourdhui`);

    await page.goto('/journal/ajouter?repas=lunch');
    await page.getByTestId('food-search-input').fill(lang.query);
    await expect(page.getByTestId('food-result').first()).toBeVisible();
    await snap(page, `${L}-2-iphone-recherche-${lang.query.toLowerCase()}`);

    await page.goto('/entrainement');
    await page.getByTestId('coach-own-session').click();
    await page.getByTestId('training-start-empty').click();
    await page.getByTestId('session-add-exercise').click();
    await page.getByTestId('picker-search').fill('squat');
    await page.getByTestId('picker-result').first().click();
    await expect(page.getByTestId('session-exercise').first()).toBeVisible();
    await snap(page, `${L}-3-iphone-seance`);

    await page.goto('/entrainement/exercices/Barbell_Squat');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await snap(page, `${L}-4-iphone-fiche-exercice`);
    await close(page);

    const pc = await open(browser, PC, lang);
    await pc.goto('/');
    await snap(pc, `${L}-5-pc-aujourdhui`);
    await close(pc);
  }

  if (MAIL && existsSync(MAIL)) {
    const ctx = await browser.newContext({ ...IPHONE, colorScheme: 'light' });
    const page = await ctx.newPage();
    await page.setContent(readFileSync(MAIL, 'utf8'));
    await page.screenshot({ path: join(DIR!, 'de-6-email-iphone.png'), fullPage: true });
    await page.setViewportSize({ width: 900, height: 700 });
    await page.screenshot({ path: join(DIR!, 'de-6-email-pc.png'), fullPage: true });
    await ctx.close();
  }
});
