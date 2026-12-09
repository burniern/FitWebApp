import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { WorkoutTemplate } from '../../shared/types';
import { apiLogin, baseUrl, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS } from './helpers';

/**
 * Captures de la phase 20 « Entraînement + » sur iPhone 14 et PC 1440 px, thème clair, deviceScaleFactor 2 :
 * programmes maison, modèle en superset, séance groupée, mode salle, échauffement calculé, record au poids du corps,
 * étirements guidés et onglet Records. Exécutée seulement si P20_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P20_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P20_SCREENS_DIR.');
test.setTimeout(400_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const SUPERSETS = 'Maison intermédiaire, en supersets';

async function snap(page: Page, name: string, fullPage = false): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(700);
  if (!fullPage) {
    await page.screenshot({ path: join(DIR!, `${name}.png`) });
    return;
  }
  const viewport = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
  await page.setViewportSize(viewport);
}

async function account(browser: Browser, prefix: string): Promise<string> {
  const acc = await createAccountViaApi({ prefix, displayName: 'Julien' });
  const ctx = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(ctx.request, acc);
  await completeOnboardingApi(ctx.request);
  // Séance précédente : 12 pompes (le record de 15 tombera aujourd'hui).
  const id = randomUUID();
  const set = { id: randomUUID(), exercise_id: 'FWA_Pushup', exercise_order: 0, set_index: 0, reps: 12, weight_kg: null, rest_s: 60, done: true, is_warmup: false, completed_at: '2026-12-02T08:05:00.000Z' };
  await ctx.request.put(`/api/workouts/${id}`, {
    headers: CSRF_HEADERS,
    data: { id, name: 'Maison', status: 'active', started_at: '2026-12-02T08:00:00.000Z', ended_at: null, template_id: null, program_id: null, program_day_index: null, notes: null, sets: [set] },
  });
  await ctx.request.post(`/api/workouts/${id}/finish`, { headers: CSRF_HEADERS });
  // Modèle en superset (développé couché + rowing haltère).
  const tpl = await ctx.request.post('/api/templates', {
    headers: CSRF_HEADERS,
    data: {
      name: 'Haut du corps en superset',
      notes: null,
      exercises: [
        { exercise_id: 'FWA_Pushup', sets: 3, reps: '10-15', rest_s: 60, group: 'A' },
        { exercise_id: 'FWA_Reverse_Lunge', sets: 3, reps: '10-12', rest_s: 60, group: 'A' },
        { exercise_id: 'FWA_Forearm_Plank', sets: 3, reps: '30-45 s', rest_s: 45 },
      ],
      groups: [{ key: 'A', kind: 'superset', rounds: 3, rest_s: 90 }],
    },
  });
  expect(tpl.status(), await tpl.text()).toBeLessThan(300);
  const cookie = (await ctx.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  await ctx.close();
  return cookie;
}

async function open(browser: Browser, device: BrowserContextOptions, cookie: string): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  const page = await ctx.newPage();
  const res = await page.request.put('/api/account/preferences', {
    headers: CSRF_HEADERS,
    data: { theme: 'light', comfort: false, locale: 'fr', region: 'CH', unit_system: 'metric' },
  });
  expect(res.status()).toBeLessThan(300);
  return page;
}

test('captures phase 20 : entraînement + (iPhone et PC)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  for (const [label, device] of [['iphone', IPHONE], ['pc', PC]] as const) {
    const cookie = await account(browser, `p20shots${label}`);
    const page = await open(browser, device, cookie);

    // Programmes maison.
    await page.goto('/entrainement/programmes');
    await expect(page.getByTestId('programs-group-home')).toBeVisible();
    await snap(page, `${label}-programmes-maison`, true);
    await page.getByTestId('programs-group-home').getByTestId('program-item').filter({ hasText: SUPERSETS }).click();
    await expect(page.getByTestId('prescription-group').first()).toBeVisible();
    await snap(page, `${label}-programme-maison-supersets`, true);

    // Modèle en superset dans l'éditeur.
    const templates = (await (await page.request.get('/api/templates')).json()) as WorkoutTemplate[];
    await page.goto(`/entrainement/modeles/${templates[0]!.id}`);
    await expect(page.getByTestId('editor-group')).toBeVisible();
    await snap(page, `${label}-modele-superset-editeur`, true);
    await page.getByTestId('editor-group-settings').click();
    await expect(page.getByTestId('group-settings')).toBeVisible();
    await snap(page, `${label}-reglages-groupe`);
    await page.keyboard.press('Escape');

    // Séance depuis le modèle : cartes A1 / A2.
    await page.getByTestId('template-start').click();
    await expect(page).toHaveURL(/\/entrainement\/seance$/);
    const cards = page.getByTestId('session-exercise');
    await cards.nth(0).getByTestId('set-reps').first().fill('15');
    await cards.nth(0).getByTestId('set-done').first().click();
    await snap(page, `${label}-seance-superset`);

    // Échauffement calculé : squat à la barre à 100 kg.
    await page.getByTestId('session-add-exercise').click();
    await page.getByTestId('picker-search').fill('squat');
    await page.getByTestId('picker-result').filter({ has: page.getByText('Squat à la barre', { exact: true }) }).first().click();
    const squat = page.getByTestId('session-exercise').filter({ hasText: 'Squat à la barre' });
    await squat.getByTestId('set-weight').first().fill('100');
    await squat.getByTestId('set-weight').first().blur();
    await squat.getByTestId('warmup-open').click();
    await expect(page.getByTestId('warmup-step')).toHaveCount(4);
    await snap(page, `${label}-echauffement-calcule`);
    await page.keyboard.press('Escape');

    // Mode salle : A2, tour 1/3.
    await page.getByTestId('gym-mode-toggle').click();
    await expect(page.getByTestId('gym-group')).toBeVisible();
    await snap(page, `${label}-mode-salle-superset`);
    await page.getByTestId('gym-set-done').click();
    await page.getByTestId('gym-mode-exit').click();

    // Fin de séance : record au poids du corps, étirements guidés.
    await page.getByTestId('session-finish').click();
    await page.getByTestId('finish-confirm').click();
    await expect(page.getByTestId('summary-record').first()).toBeVisible();
    await snap(page, `${label}-recapitulatif-record-etirements`, true);
    await page.getByTestId('stretch-start').click();
    await expect(page.getByTestId('stretch-step')).toBeVisible();
    await page.getByTestId('stretch-step').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(DIR!, `${label}-etirement-guide.png`) });

    // Progrès → Records.
    await page.goto('/progres');
    await page.getByRole('tab', { name: 'Records' }).click();
    await expect(page.getByTestId('records-reps').first()).toBeVisible();
    await snap(page, `${label}-progres-records-poids-du-corps`, true);
    await page.context().close();
  }
});
