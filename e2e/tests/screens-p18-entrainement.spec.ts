import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { Program } from '../../shared/types';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, daysAgoISO } from './helpers';

/**
 * Captures de la phase 18 (cardio, programmes doux) sur iPhone et PC, thème clair, deviceScaleFactor 2 :
 * saisie du cardio, historique et records, programme doux et séance douce en mode grand confort.
 * Exécutée seulement si P18_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P18_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P18_SCREENS_DIR.');
test.setTimeout(300_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const BALANCE = 'Équilibre et prévention des chutes';

async function snap(page: Page, name: string, fullPage = false): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(700);
  if (!fullPage) {
    await page.screenshot({ path: join(DIR!, `${name}.png`) });
    return;
  }
  // Pleine page : fenêtre agrandie à la hauteur du contenu (en-tête et barre de navigation fixes à leur place).
  const viewport = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
  await page.setViewportSize(viewport);
}

async function put(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.put(url, { headers: CSRF_HEADERS, data });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

async function open(browser: Browser, device: BrowserContextOptions, cookie: string, comfort: boolean): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  const page = await ctx.newPage();
  await put(page, '/api/account/preferences', { theme: 'light', comfort, locale: 'fr', region: 'CH', unit_system: 'metric' });
  return page;
}

test('captures phase 18 : cardio et programmes doux (iPhone et PC)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  const account = await createAccountViaApi({ prefix: 'p18shots', displayName: 'Monique' });
  const login = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(login.request, account);
  await completeOnboardingApi(login.request);
  const cookie = (await login.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;

  // Historique de cardio réaliste (6 semaines) : course, marche, vélo, natation.
  const sessions: Array<[number, string, number, number | null]> = [
    [40, 'run', 1980, 5000],
    [33, 'walk', 3000, 4200],
    [26, 'run', 2400, 6500],
    [19, 'ride_outdoor', 4200, 32000],
    [12, 'run', 3300, 10000],
    [8, 'swim', 1800, 1200],
    [5, 'run', 1740, 5000],
    [2, 'walk', 2700, 3800],
  ];
  await login.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: daysAgoISO(45), weight_kg: 68 } });
  for (const [ago, activity, duration_s, distance_m] of sessions) {
    const res = await login.request.put(`/api/cardio/${randomUUID()}`, {
      headers: CSRF_HEADERS,
      data: { activity, started_at: `${daysAgoISO(ago)}T07:30:00.000Z`, duration_s, distance_m, rpe: 5 },
    });
    expect(res.status(), await res.text()).toBe(200);
  }
  const programs = (await (await login.request.get('/api/programs')).json()) as Program[];
  const balance = programs.find((p) => p.name === BALANCE)!;
  await login.close();

  for (const [label, device] of [['iphone', IPHONE], ['pc', PC]] as const) {
    // Saisie du cardio (options déployées) et historique / records.
    const page = await open(browser, device, cookie, false);
    await page.goto('/entrainement/cardio/nouveau');
    await page.getByTestId('cardio-activity-run').click();
    await page.getByTestId('cardio-duration-min').fill('32');
    await page.getByTestId('cardio-duration-s').fill('30');
    await page.getByTestId('cardio-distance').fill('5,4');
    await page.getByTestId('cardio-more-toggle').click();
    await page.getByTestId('cardio-rpe-6').click();
    await snap(page, `${label}-cardio-saisie`, label === 'iphone');
    await page.goto('/entrainement/cardio');
    await expect(page.getByTestId('record-distance').first()).toBeVisible();
    await snap(page, `${label}-cardio-historique-records`, true);
    await page.context().close();

    // Programme doux et séance douce en mode grand confort.
    const comfort = await open(browser, device, cookie, true);
    await comfort.goto('/entrainement/programmes');
    await expect(comfort.getByTestId('programs-group-gentle')).toBeVisible();
    await snap(comfort, `${label}-programmes-doux-confort`, true);
    await comfort.goto(`/entrainement/programmes/${balance.id}`);
    await expect(comfort.getByTestId('gentle-notice')).toBeVisible();
    await snap(comfort, `${label}-programme-equilibre-confort`, true);
    if (!(await comfort.getByTestId('program-deactivate').isVisible())) await comfort.getByTestId('program-activate').first().click();
    await comfort.goto('/entrainement');
    const resume = comfort.getByTestId('training-resume');
    const start = comfort.getByTestId('training-start-program-day');
    await expect(resume.or(start).first()).toBeVisible();
    if (await resume.isVisible()) await resume.click();
    else await start.click();
    await expect(comfort).toHaveURL(/\/entrainement\/seance$/);
    await expect(comfort.getByTestId('gentle-notice')).toBeVisible();
    await snap(comfort, `${label}-seance-douce-confort`);
    const timed = comfort.getByTestId('session-exercise').filter({ has: comfort.getByTestId('set-timer-start') }).first();
    await timed.scrollIntoViewIfNeeded();
    await timed.getByTestId('set-timer-start').first().click();
    await comfort.waitForTimeout(3_000);
    await timed.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await comfort.screenshot({ path: join(DIR!, `${label}-seance-douce-minuteur-confort.png`) });
    await timed.getByTestId('set-timer-stop').click();
    await comfort.context().close();
  }
});
