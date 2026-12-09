import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, localISO, type TestAccount } from './helpers';

/**
 * Captures de la phase 18 (objectifs jours d'entraînement / jours de repos) : réglage dans Profil › Objectifs,
 * Aujourd'hui en jour d'entraînement et en jour de repos, Progrès › Nutrition ; iPhone et PC, thème clair,
 * deviceScaleFactor 2, fenêtre visible. Exécutée seulement si P18_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P18_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P18_SCREENS_DIR.');
test.setTimeout(240_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(600);
  // Messages éphémères (« prête hors ligne », « objectif mis à jour ») : fermés avant la capture.
  for (const b of await page.getByTestId('toast-dismiss').all()) await b.click().catch(() => undefined);
  await expect(page.getByTestId('toast-dismiss')).toHaveCount(0);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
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

/** Profil › Objectifs : carte du réglage (`part` = début de la carte ou aperçu des objectifs). */
async function showSetting(page: Page, part: 'top' | 'preview'): Promise<void> {
  if (!page.url().endsWith('/profil/objectifs')) await page.goto('/profil/objectifs');
  await expect(page.getByTestId('cycling-training-kcal')).toBeVisible();
  const target = part === 'top' ? page.getByTestId('cycling-fields') : page.getByTestId('cycling-training');
  await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await page.evaluate(() => window.scrollBy(0, -140));
}

test('captures phase 18 : réglage, Aujourd’hui (entraînement / repos), iPhone et PC', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  const account = await createAccountViaApi({ prefix: 'p18', displayName: 'Camille' });
  const cookie = await loginCookie(browser, account);
  const phone = await open(browser, IPHONE, cookie);
  const today = localISO(new Date());

  await ok(
    await phone.request.put('/api/cycling', {
      headers: CSRF_HEADERS,
      data: { enabled: true, gap_mode: 'preset', gap_kcal: 400, split: 'carbs', training_days_source: 'manual', training_days_per_week: 3 },
    }),
  );
  for (const [meal, name, kcal, p, c, f, q] of [
    ['breakfast', 'Flocons d’avoine au lait', 380, 14, 60, 8, 250],
    ['lunch', 'Riz, poulet et légumes', 160, 12, 18, 4, 450],
  ] as const) {
    await ok(
      await phone.request.post('/api/diary/entries', {
        headers: CSRF_HEADERS,
        data: { date: today, meal, quantity_g: q, name, per100: { kcal: kcal / (q / 100), protein_g: p, carbs_g: c, fat_g: f }, origin: 'manual' },
      }),
    );
  }

  // iPhone : réglage, puis jour de repos (aucune séance).
  await showSetting(phone, 'top');
  await snap(phone, 'p18-reglage-iphone');
  await showSetting(phone, 'preview');
  await snap(phone, 'p18-reglage-apercu-iphone');
  await phone.goto('/');
  await expect(phone.getByTestId('day-type')).toHaveAttribute('data-day-type', 'rest');
  await snap(phone, 'p18-aujourdhui-repos-iphone');

  // Une séance terminée aujourd'hui → jour d'entraînement.
  const id = randomUUID();
  const started = new Date(Date.now() - 60 * 60_000).toISOString();
  await ok(
    await phone.request.put(`/api/workouts/${id}`, {
      headers: CSRF_HEADERS,
      data: {
        id, name: 'Haut du corps', status: 'done', started_at: started, ended_at: new Date().toISOString(),
        template_id: null, program_id: null, program_day_index: null, notes: null,
        sets: [{ id: randomUUID(), exercise_id: 'Barbell_Squat', exercise_order: 0, set_index: 0, reps: 10, weight_kg: 40, rest_s: 90, done: true, is_warmup: false, completed_at: null }],
      },
    }),
  );
  await phone.goto('/');
  await expect(phone.getByTestId('day-type')).toHaveAttribute('data-day-type', 'training');
  await snap(phone, 'p18-aujourdhui-entrainement-iphone');
  await phone.goto('/progres');
  await phone.getByTestId('progress-tab-nutrition').click();
  await expect(phone.getByTestId('nutrition-legend-cycling')).toBeVisible();
  await snap(phone, 'p18-progres-nutrition-iphone');

  // PC : réglage, jour d'entraînement, puis jour de repos choisi à la main.
  const pc = await open(browser, PC, cookie);
  await showSetting(pc, 'top');
  await snap(pc, 'p18-reglage-pc');
  await pc.goto('/');
  await expect(pc.getByTestId('day-type')).toHaveAttribute('data-day-type', 'training');
  await snap(pc, 'p18-aujourdhui-entrainement-pc');
  await pc.getByTestId('day-type-switch').click();
  await expect(pc.getByTestId('day-type')).toHaveAttribute('data-day-type', 'rest');
  await snap(pc, 'p18-aujourdhui-repos-pc');
  await ok(await pc.request.put('/api/cycling/day', { headers: CSRF_HEADERS, data: { date: today, type: 'auto' } }));
});
