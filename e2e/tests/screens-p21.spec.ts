import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Locator, type Page } from '@playwright/test';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, daysAgoISO, type TestAccount } from './helpers';

/**
 * Captures de la phase 21 (santé et données) : bien-être dans Progrès, carte Aujourd'hui, préférences, rapport
 * imprimable, import avec aperçu, Raccourcis (jeton créé, guide) ; iPhone 14 et PC 1440 px, thème clair,
 * deviceScaleFactor 2. Exécutée seulement si P21_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P21_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P21_SCREENS_DIR.');
test.setTimeout(240_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function snap(page: Page, name: string, opts: { fullPage?: boolean } = {}): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  for (const b of await page.getByTestId('toast-dismiss').all()) await b.click().catch(() => undefined);
  await expect(page.getByTestId('toast-dismiss')).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(DIR!, `${name}.png`), fullPage: opts.fullPage ?? false });
}

async function scrollTo(page: Page, target: Locator, offset = 120): Promise<void> {
  await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.evaluate((o) => window.scrollBy(0, -o), offset);
}

async function ok(res: { status(): number; text(): Promise<string> }): Promise<void> {
  expect(res.status(), await res.text()).toBeLessThanOrEqual(299);
}

async function open(browser: Browser, device: BrowserContextOptions, cookie: string): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  const page = await ctx.newPage();
  await ok(await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { theme: 'light', comfort: false, locale: 'fr', region: 'CH' } }));
  return page;
}

async function loginCookie(browser: Browser, account: TestAccount): Promise<string> {
  const ctx = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(ctx.request, account);
  await completeOnboardingApi(ctx.request);
  const cookie = (await ctx.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  await ctx.close();
  return cookie;
}

/** 30 jours de bien-être, de poids et de tension plausibles (variations régulières, sans hasard). */
async function seed(page: Page): Promise<void> {
  for (let i = 29; i >= 0; i--) {
    const date = daysAgoISO(i);
    const wave = Math.sin(i / 3);
    await ok(
      await page.request.put('/api/wellbeing/day', {
        headers: CSRF_HEADERS,
        data: {
          date,
          sleep_min: Math.round(430 + 35 * wave),
          sleep_quality: 3 + Math.round(wave),
          steps: Math.round(7800 + 2600 * Math.cos(i / 2)),
          energy: 3 + Math.round(Math.cos(i / 4)),
          mood: 4 + Math.round(Math.sin(i / 5) - 0.3),
          resting_hr: Math.round(60 + 3 * wave),
        },
      }),
    );
    if (i % 3 === 0) {
      const at = new Date(`${date}T07:15:00`);
      await ok(
        await page.request.post('/api/blood-pressure', {
          headers: CSRF_HEADERS,
          data: { measured_at: at.toISOString(), systolic: Math.round(126 + 5 * wave), diastolic: Math.round(81 + 3 * wave), pulse: 62 },
        }),
      );
    }
    if (i % 4 === 0) {
      await ok(await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date, weight_kg: Math.round((76 - (29 - i) * 0.06) * 10) / 10 } }));
    }
  }
  await ok(await page.request.put('/api/wellbeing/settings', { headers: CSRF_HEADERS, data: { enabled: true, vitals_enabled: true, today_card: true } }));
}

const CSV = ['date;weight_kg;note', `${daysAgoISO(60)};77,4;`, `${daysAgoISO(59)};77,1;`, `${daysAgoISO(58)};76,9;matin`, `${daysAgoISO(4)};75,8;`, `${daysAgoISO(57)};999;`].join('\r\n');

async function importPreview(page: Page): Promise<void> {
  await page.goto('/profil/donnees');
  const card = page.getByTestId('import-card');
  await card.getByTestId('import-kind').selectOption('weights');
  await card.getByTestId('import-file').setInputFiles({ name: 'poids-balance.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV, 'utf8') });
  await expect(card.getByTestId('import-preview')).toBeVisible();
}

test('captures phase 21 : bien-être, rapport, import, Raccourcis — iPhone et PC', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  const account = await createAccountViaApi({ prefix: 'p21', displayName: 'Camille Rochat' });
  const cookie = await loginCookie(browser, account);
  const phone = await open(browser, IPHONE, cookie);
  await seed(phone);

  // Progrès › Bien-être : saisie rapide, moyennes et courbes, tension.
  await phone.goto('/progres?onglet=bien-etre');
  await expect(phone.getByTestId('wellbeing-form')).toBeVisible();
  await snap(phone, 'p21-bien-etre-saisie-iphone');
  await scrollTo(phone, phone.getByTestId('bp-card'));
  await snap(phone, 'p21-bien-etre-tension-iphone');
  await scrollTo(phone, phone.getByTestId('wellbeing-averages'), 160);
  await snap(phone, 'p21-bien-etre-courbes-iphone');
  await scrollTo(phone, phone.getByTestId('health-reference'), 300);
  await snap(phone, 'p21-bien-etre-reperes-iphone');

  // Aujourd'hui : carte compacte.
  await phone.goto('/');
  await scrollTo(phone, phone.getByTestId('today-wellbeing'));
  await snap(phone, 'p21-aujourdhui-carte-iphone');

  // Préférences › Bien-être.
  await phone.goto('/profil/preferences');
  await scrollTo(phone, phone.getByTestId('pref-wellbeing'));
  await snap(phone, 'p21-preferences-iphone');

  // Rapport : réglages puis page imprimable.
  await phone.goto('/profil/rapport');
  await phone.getByTestId('report-preset-30').click();
  await phone.getByTestId('report-section-wellbeing').click();
  await phone.getByTestId('report-section-vitals').click();
  await snap(phone, 'p21-rapport-reglages-iphone');
  await phone.getByTestId('report-open').click();
  await expect(phone.getByTestId('report-sheet')).toBeVisible();
  await snap(phone, 'p21-rapport-iphone');

  // Import avec aperçu.
  await importPreview(phone);
  await scrollTo(phone, phone.getByTestId('import-preview'), 200);
  await snap(phone, 'p21-import-apercu-iphone');

  // Raccourcis : jeton créé (affiché une fois) puis guide.
  await phone.goto('/profil/raccourcis');
  await phone.getByTestId('token-name').fill('iPhone de Camille – eau');
  await phone.getByTestId('token-scope-steps').click();
  await phone.getByTestId('token-create-submit').click();
  await expect(phone.getByTestId('token-value')).toBeVisible();
  await snap(phone, 'p21-raccourcis-jeton-iphone');
  await phone.getByTestId('token-done').click();
  await scrollTo(phone, phone.getByTestId('shortcut-guide'));
  await snap(phone, 'p21-raccourcis-guide-iphone');

  // PC 1440 px.
  const pc = await open(browser, PC, cookie);
  await pc.goto('/progres?onglet=bien-etre');
  await expect(pc.getByTestId('wellbeing-form')).toBeVisible();
  await snap(pc, 'p21-bien-etre-pc');
  await pc.goto('/');
  await snap(pc, 'p21-aujourdhui-pc');
  await pc.goto('/profil/rapport');
  await pc.getByTestId('report-section-wellbeing').click();
  await pc.getByTestId('report-section-vitals').click();
  await pc.getByTestId('report-open').click();
  await expect(pc.getByTestId('report-sheet')).toBeVisible();
  await snap(pc, 'p21-rapport-pc', { fullPage: true });
  await pc.emulateMedia({ media: 'print' });
  await snap(pc, 'p21-rapport-impression-pc', { fullPage: true });
  await pc.emulateMedia({ media: 'screen' });
  await importPreview(pc);
  await snap(pc, 'p21-import-pc');
  await pc.goto('/profil/raccourcis');
  await snap(pc, 'p21-raccourcis-pc');
});
