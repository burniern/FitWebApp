import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { BatchPlanSummary } from '../../shared/types';
import { baseUrl, CSRF_HEADERS, daysAgoISO, localISO, login, mainAccount, serverState } from './helpers';

/**
 * Captures de fin de phase 13 : une vingtaine d'écrans clés, FENÊTRE VISIBLE (pas la page entière : pas d'artefact
 * de barre fixe), deviceScaleFactor 2. iPhone sombre / clair / grand confort, tablette en mode salle (paysage),
 * PC clair, et un écran en impérial + kJ. Exécutée seulement si P13_FINAL_DIR est défini (hors CI).
 */
const DIR = process.env.P13_FINAL_DIR ?? null;
const KEY = 'p13final';
const SQUAT_ID = 'Barbell_Squat';

test.skip(!DIR, 'Captures uniquement avec P13_FINAL_DIR.');
test.setTimeout(600_000);

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tsx = resolve(e2eDir, '../server/node_modules/.bin/tsx');

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const TABLET_LANDSCAPE: BrowserContextOptions = { ...devices['iPad (gen 7)'], viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function put(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.put(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}
async function post<T>(page: Page, url: string, data: unknown): Promise<T> {
  const res = await page.request.post(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(DIR!, `${name}.png`) }); // fenêtre visible
}

async function open(browser: Browser, device: BrowserContextOptions, prefs: Record<string, unknown>): Promise<Page> {
  const theme = prefs.theme === 'light' ? 'light' : 'dark';
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: theme, locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  const page = await ctx.newPage();
  await login(page, { account: KEY });
  await put(page, '/api/account/preferences', { unit_system: 'metric', energy_unit: 'kcal', comfort: false, ...prefs });
  await page.goto('/');
  return page;
}

async function seed(page: Page): Promise<number> {
  const today = localISO(new Date());
  const per100 = (kcal: number, p: number, c: number, f: number) => ({ kcal, protein_g: p, carbs_g: c, fat_g: f });
  for (let i = 0; i < 10; i++) await post(page, '/api/weights', { date: daysAgoISO(27 - i * 3), weight_kg: Math.round((82 - i * 0.35) * 10) / 10 });
  await post(page, '/api/measurements', { date: today, waist_cm: 84, hips_cm: 98, chest_cm: 101, arm_cm: 34, thigh_cm: 57, neck_cm: 38, body_fat_pct: 18 });
  const entries: Array<[string, string, number, ReturnType<typeof per100>]> = [
    ['breakfast', 'Flocons d’avoine', 60, per100(370, 13, 59, 7)],
    ['breakfast', 'Lait demi-écrémé', 250, per100(47, 3.4, 4.9, 1.5)],
    ['lunch', 'Riz complet', 180, per100(350, 7.5, 72, 2.6)],
    ['lunch', 'Blanc de poulet grillé', 150, per100(165, 31, 0, 3.6)],
    ['snack', 'Pomme', 150, per100(52, 0.3, 14, 0.2)],
  ];
  for (const [meal, name, q, p] of entries) await post(page, '/api/diary/entries', { date: today, meal, quantity_g: q, name, per100: p, origin: 'manual' });
  await post(page, '/api/diary/water', { date: today, ml: 750 });
  for (let d = 1; d < 7; d++) {
    await post(page, '/api/diary/entries', { date: daysAgoISO(d), meal: 'lunch', quantity_g: 400 + d * 40, name: 'Repas', per100: per100(420, 22, 45, 14), origin: 'manual' });
  }
  for (let w = 0; w < 3; w++) {
    const started = new Date(Date.now() - (9 - w * 3) * 86_400_000);
    await put(page, `/api/workouts/${randomUUID()}`, {
      name: 'Jambes',
      status: 'done',
      started_at: started.toISOString(),
      ended_at: new Date(started.getTime() + 3_600_000).toISOString(),
      sets: [0, 1, 2].map((i) => ({
        id: randomUUID(),
        exercise_id: SQUAT_ID,
        exercise_order: 0,
        set_index: i,
        reps: 8,
        weight_kg: 60 + w * 2.5,
        rest_s: 120,
        done: true,
        is_warmup: false,
        completed_at: null,
      })),
    });
  }
  const account = await mainAccount(KEY);
  execFileSync(tsx, [join(e2eDir, 'scripts/seed-batch-library.ts'), join(serverState().dataDir, 'fitwebapp.db'), account.username], {
    cwd: resolve(e2eDir, '../server'),
    env: { ...process.env, NODE_NO_WARNINGS: '1' },
    encoding: 'utf8',
  });
  const plan = await post<BatchPlanSummary>(page, '/api/batch/plans', {
    start_date: today,
    days: 3,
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
  return plan.id;
}

/** Séance en cours avec le squat (créée par l'interface, comme un utilisateur). */
async function startSession(page: Page): Promise<void> {
  const active = await page.request.get('/api/workouts/active');
  if (active.status() === 200 && (await active.text()) !== 'null') {
    await page.goto('/entrainement/seance');
    await expect(page.getByTestId('session-exercise').first()).toBeVisible();
    return;
  }
  await page.goto('/entrainement');
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await page.getByTestId('session-add-exercise').click();
  await page.getByTestId('picker-search').fill('squat');
  await page.getByTestId('picker-result').first().click();
  await expect(page.getByTestId('session-exercise').first()).toBeVisible();
}

test('captures finales de la phase 13', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  let planId = 0;

  // ── iPhone sombre ──
  {
    const page = await open(browser, IPHONE, { theme: 'dark' });
    planId = await seed(page);
    await page.goto('/');
    await snap(page, '01-iphone-sombre-aujourdhui');
    await page.goto('/journal');
    await snap(page, '02-iphone-sombre-journal');
    await page.goto('/journal/ajouter?repas=dinner');
    await snap(page, '03-iphone-sombre-ajout-aliment');
    await page.goto('/progres');
    await snap(page, '04-iphone-sombre-progres-poids');
    await page.goto('/entrainement');
    await snap(page, '05-iphone-sombre-entrainement');
    await startSession(page);
    await snap(page, '06-iphone-sombre-seance');
    await page.goto('/profil');
    await snap(page, '07-iphone-sombre-profil');
    await page.context().close();
  }

  // ── iPhone clair ──
  {
    const page = await open(browser, IPHONE, { theme: 'light' });
    await page.goto('/');
    await snap(page, '08-iphone-clair-aujourdhui');
    await page.goto('/journal');
    await snap(page, '09-iphone-clair-journal');
    await page.goto('/progres?onglet=nutrition');
    await snap(page, '10-iphone-clair-progres-nutrition');
    await page.goto(`/nutrition/batch/${planId}`);
    await snap(page, '11-iphone-clair-batch-plan');
    await page.goto('/profil/preferences');
    await snap(page, '12-iphone-clair-preferences');
    await page.context().close();
  }

  // ── iPhone grand confort ──
  {
    const page = await open(browser, IPHONE, { theme: 'dark', comfort: true });
    await page.goto('/');
    await snap(page, '13-iphone-confort-aujourdhui');
    await page.goto('/journal');
    await snap(page, '14-iphone-confort-journal');
    await startSession(page);
    await snap(page, '15-iphone-confort-seance');
    await page.goto('/profil');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await snap(page, '16-iphone-confort-profil-bas-de-page');
    await page.context().close();
  }

  // ── Tablette : mode salle (paysage) ──
  {
    const page = await open(browser, TABLET_LANDSCAPE, { theme: 'dark' });
    await startSession(page);
    const suggest = page.getByTestId('gym-mode-suggest-accept');
    if (await suggest.isVisible().catch(() => false)) await suggest.click();
    else if (!(await page.getByTestId('gym-mode').isVisible().catch(() => false))) await page.getByTestId('gym-mode-toggle').click();
    await expect(page.getByTestId('gym-mode')).toBeVisible();
    await snap(page, '17-tablette-mode-salle-paysage');
    await page.context().close();
  }

  // ── PC clair ──
  {
    const page = await open(browser, PC, { theme: 'light' });
    await page.goto('/');
    await snap(page, '18-pc-clair-aujourdhui');
    await page.goto('/journal');
    await snap(page, '19-pc-clair-journal');
    await page.goto('/progres');
    await snap(page, '20-pc-clair-progres');
    await page.goto(`/entrainement/exercices/${SQUAT_ID}`);
    await snap(page, '21-pc-clair-exercice');
    await page.goto('/profil');
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await snap(page, '22-pc-clair-profil-bas-de-page');
    await page.context().close();
  }

  // ── Impérial + kJ ──
  {
    const page = await open(browser, IPHONE, { theme: 'dark', unit_system: 'imperial', energy_unit: 'kj' });
    await page.goto('/');
    await snap(page, '23-iphone-imperial-aujourdhui');
    await startSession(page);
    await snap(page, '24-iphone-imperial-seance');
    // Séance laissée en cours : abandon pour ne pas gêner d'autres specs.
    const active = (await (await page.request.get('/api/workouts/active')).json()) as { id: string } | null;
    if (active) await page.request.delete(`/api/workouts/${active.id}`, { headers: CSRF_HEADERS });
    await put(page, '/api/account/preferences', { unit_system: 'metric', energy_unit: 'kcal' });
    await page.context().close();
  }
});
