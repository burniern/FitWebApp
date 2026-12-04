import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { baseUrl, CSRF_HEADERS, daysAgoISO, localISO, login } from './helpers';

/**
 * Captures de la phase 14 (italien et anglais) : Aujourd'hui, Journal, séance, Profil, Préférences, inscription,
 * sur iPhone et PC, deviceScaleFactor 2, fenêtre visible. Exécutée seulement si P14_ITEN_DIR est défini (hors CI).
 */
const DIR = process.env.P14_ITEN_DIR ?? null;
const KEY = 'p14shots';

test.skip(!DIR, 'Captures uniquement avec P14_ITEN_DIR.');
test.setTimeout(600_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const LANGS = [
  { lang: 'it', locale: 'it-CH', region: 'CH' },
  { lang: 'en', locale: 'en-GB', region: 'GB' },
] as const;

async function api(page: Page, method: 'put' | 'post', url: string, data: unknown): Promise<void> {
  const res = await page.request[method](url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

/** Toast d'installation hors ligne (premier chargement), dans les trois langues : il masquerait le contenu. */
const OFFLINE_READY = /prête à fonctionner hors ligne|pronta a funzionare offline|ready to work offline/;

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(OFFLINE_READY)).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
}

async function seed(page: Page): Promise<void> {
  const today = localISO(new Date());
  const per100 = (kcal: number, p: number, c: number, f: number) => ({ kcal, protein_g: p, carbs_g: c, fat_g: f });
  for (let i = 0; i < 6; i++) await api(page, 'post', '/api/weights', { date: daysAgoISO(15 - i * 3), weight_kg: 74 - i * 0.3 });
  const entries: Array<[string, string, number, ReturnType<typeof per100>]> = [
    ['breakfast', 'Muesli', 60, per100(370, 11, 62, 7)],
    ['breakfast', 'Yogurt', 180, per100(65, 4, 5, 3)],
    ['lunch', 'Risotto', 300, per100(150, 3.5, 24, 4)],
    ['snack', 'Mela / Apple', 150, per100(52, 0.3, 14, 0.2)],
  ];
  for (const [meal, name, q, p] of entries) await api(page, 'post', '/api/diary/entries', { date: today, meal, quantity_g: q, name, per100: p, origin: 'manual' });
  await api(page, 'post', '/api/diary/water', { date: today, ml: 1000 });
}

async function startSession(page: Page): Promise<void> {
  // Séance recréée dans la langue courante (son nom par défaut est enregistré à la création).
  const active = (await (await page.request.get('/api/workouts/active')).json().catch(() => null)) as { id: string } | null;
  if (active) await page.request.delete(`/api/workouts/${active.id}`, { headers: CSRF_HEADERS });
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill('squat');
  await page.getByTestId('picker-result').first().click();
  await expect(page.getByTestId('session-exercise').first()).toBeVisible();
}

async function open(browser: Browser, device: BrowserContextOptions, l: (typeof LANGS)[number], comfort = false): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'dark', locale: l.locale, timezoneId: 'Europe/Zurich' });
  const page = await ctx.newPage();
  await login(page, { account: KEY });
  await api(page, 'put', '/api/account/preferences', { locale: l.lang, region: l.region, theme: 'dark', comfort, unit_system: 'metric', energy_unit: 'kcal' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', l.lang);
  return page;
}

test('captures de la phase 14 (italien, anglais)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  let seeded = false;
  try {
    for (const l of LANGS) {
      for (const [device, dname] of [[IPHONE, 'iphone'], [PC, 'pc']] as const) {
        const page = await open(browser, device, l);
        if (!seeded) {
          await seed(page);
          seeded = true;
        }
        const n = `${l.lang}-${dname}`;
        await page.goto('/');
        await snap(page, `${n}-01-aujourdhui`);
        await page.goto('/journal');
        await snap(page, `${n}-02-journal`);
        await startSession(page);
        await snap(page, `${n}-03-seance`);
        await page.goto('/profil');
        await snap(page, `${n}-04-profil`);
        await page.goto('/profil/preferences');
        await snap(page, `${n}-05-preferences`);
        // `login()` attend l'interface française : langue remise en français avant le contexte suivant.
        await page.goto('/');
        await page.waitForLoadState('networkidle');
        await api(page, 'put', '/api/account/preferences', { locale: 'fr', region: 'CH' });
        await page.reload();
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
        await page.context().close();

        // Inscription : visiteur sans compte, langue du navigateur.
        const anon = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'dark', locale: l.locale, timezoneId: 'Europe/Zurich' });
        const p = await anon.newPage();
        await p.goto('/inscription');
        await expect(p.locator('html')).toHaveAttribute('lang', l.lang);
        await snap(p, `${n}-06-inscription`);
        await anon.close();
      }
      // Mode « grand confort » (texte plus grand) sur iPhone : vérification des débordements.
      const page = await open(browser, IPHONE, l, true);
      const n = `${l.lang}-iphone-confort`;
      await page.goto('/');
      await snap(page, `${n}-01-aujourdhui`);
      await page.goto('/journal');
      await snap(page, `${n}-02-journal`);
      await startSession(page);
      await snap(page, `${n}-03-seance`);
      await page.goto('/profil/preferences');
      await snap(page, `${n}-05-preferences`);
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await api(page, 'put', '/api/account/preferences', { locale: 'fr', region: 'CH', comfort: false });
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
      await page.context().close();
    }
  } finally {
    // Séance laissée en cours et langue : remises à zéro pour les autres specs / relances.
    const ctx = await browser.newContext({ baseURL: baseUrl() });
    const page = await ctx.newPage();
    await login(page, { account: KEY }).catch(() => undefined);
    const active = (await (await page.request.get('/api/workouts/active')).json().catch(() => null)) as { id: string } | null;
    if (active) await page.request.delete(`/api/workouts/${active.id}`, { headers: CSRF_HEADERS });
    await page.request.put('/api/account/preferences', { data: { locale: 'fr', region: 'CH' }, headers: CSRF_HEADERS });
    await ctx.close();
  }
});
