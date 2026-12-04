import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import { baseUrl, CSRF_HEADERS, daysAgoISO, localISO, login } from './helpers';

/**
 * Captures de la phase 14 en ALLEMAND (de-CH) : écrans clés sur iPhone, iPhone « grand confort » et PC,
 * deviceScaleFactor 2, fenêtre visible. Relève aussi les textes qui débordent de leur conteneur (boutons, onglets,
 * titres) et le défilement horizontal de la page, dans `debordements.json`. Exécutée seulement si P14_DE_DIR est
 * défini (hors CI).
 */
const DIR = process.env.P14_DE_DIR ?? null;
const KEY = 'p14de';
const SQUAT_ID = 'Barbell_Squat';

test.skip(!DIR, 'Captures uniquement avec P14_DE_DIR.');
test.setTimeout(600_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

const overflows: Record<string, string[]> = {};

async function put(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.put(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}
async function post(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.post(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

/** Éléments dont le texte déborde (coupé ou masqué) + défilement horizontal de la page. */
async function findOverflows(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    if (document.documentElement.scrollWidth > window.innerWidth + 1) {
      out.push(`page : défilement horizontal (${document.documentElement.scrollWidth} > ${window.innerWidth})`);
    }
    const sel = 'button, a, [role="tab"], h1, h2, h3, label, th, [data-testid^="nav-"] span, nav span';
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 1 || rect.height <= 1) continue; // masqué ou réservé aux lecteurs d'écran (sr-only)
      const style = getComputedStyle(el);
      if (style.visibility === 'hidden') continue;
      const clipped = el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible';
      const outside = rect.right > window.innerWidth + 1 || rect.left < -1;
      if (clipped || outside) {
        const text = (el.innerText || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        out.push(`${el.tagName.toLowerCase()}${clipped ? ' (coupé)' : ''}${outside ? ' (hors écran)' : ''} : ${text}`);
      }
    }
    return out;
  });
}

async function snap(page: Page, name: string): Promise<void> {
  await page.waitForLoadState('networkidle');
  // Toast « prête hors ligne » (texte FR tant que la clé n'est pas traduite à l'intégration, puis DE).
  await expect(page.getByText(/prête à fonctionner hors ligne|bereit für die Offline-Nutzung/)).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
  const found = await findOverflows(page);
  if (found.length) overflows[name] = found;
}

async function open(browser: Browser, device: BrowserContextOptions, prefs: Record<string, unknown>): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'dark', locale: 'de-CH', timezoneId: 'Europe/Zurich' });
  const page = await ctx.newPage();
  await login(page, { account: KEY });
  await put(page, '/api/account/preferences', { locale: 'de', region: 'CH', unit_system: 'metric', energy_unit: 'kcal', theme: 'dark', comfort: false, ...prefs });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  return page;
}

/** Remet le compte en français (l'aide `login` attend la navigation française) et ferme le contexte. */
async function close(page: Page): Promise<void> {
  await put(page, '/api/account/preferences', { locale: 'fr', theme: 'dark', comfort: false });
  await page.context().close();
}

async function seed(page: Page): Promise<void> {
  const today = localISO(new Date());
  const per100 = (kcal: number, p: number, c: number, f: number) => ({ kcal, protein_g: p, carbs_g: c, fat_g: f });
  for (let i = 0; i < 10; i++) await post(page, '/api/weights', { date: daysAgoISO(27 - i * 3), weight_kg: Math.round((82 - i * 0.35) * 10) / 10 });
  await post(page, '/api/measurements', { date: today, waist_cm: 84, hips_cm: 98, chest_cm: 101, arm_cm: 34, thigh_cm: 57, neck_cm: 38, body_fat_pct: 18 });
  const entries: Array<[string, string, number, ReturnType<typeof per100>]> = [
    ['breakfast', 'Haferflocken', 60, per100(370, 13, 59, 7)],
    ['breakfast', 'Milch teilentrahmt', 250, per100(47, 3.4, 4.9, 1.5)],
    ['lunch', 'Vollkornreis', 180, per100(350, 7.5, 72, 2.6)],
    ['lunch', 'Pouletbrust grilliert', 150, per100(165, 31, 0, 3.6)],
    ['snack', 'Apfel', 150, per100(52, 0.3, 14, 0.2)],
  ];
  for (const [meal, name, q, p] of entries) await post(page, '/api/diary/entries', { date: today, meal, quantity_g: q, name, per100: p, origin: 'manual' });
  await post(page, '/api/diary/water', { date: today, ml: 1250 });
  for (let w = 0; w < 3; w++) {
    const started = new Date(Date.now() - (9 - w * 3) * 86_400_000);
    await put(page, `/api/workouts/${randomUUID()}`, {
      name: 'Beine',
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
}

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

async function screens(page: Page, prefix: string, withTraining = true): Promise<void> {
  await page.goto('/');
  await snap(page, `${prefix}-01-heute`);
  await page.goto('/journal');
  await snap(page, `${prefix}-02-tagebuch`);
  await page.goto('/journal/ajouter?repas=dinner');
  await snap(page, `${prefix}-03-lebensmittel-hinzufuegen`);
  await page.goto('/journal/ajouter?repas=snack');
  await snap(page, `${prefix}-03b-zwischenmahlzeit-hinzufuegen`);
  await page.goto('/entrainement');
  await snap(page, `${prefix}-04-training`);
  if (withTraining) {
    await startSession(page);
    await snap(page, `${prefix}-05-laufendes-training`);
  }
  await page.goto('/progres');
  await snap(page, `${prefix}-06-fortschritt`);
  await page.goto('/profil');
  await snap(page, `${prefix}-07-profil`);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await snap(page, `${prefix}-08-profil-unten`);
  await page.goto('/profil/preferences');
  await snap(page, `${prefix}-09-einstellungen`);
}

test('captures en allemand (phase 14)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });

  {
    const page = await open(browser, IPHONE, {});
    await seed(page);
    await screens(page, 'iphone');
    await close(page);
  }
  {
    const page = await open(browser, IPHONE, { comfort: true });
    await screens(page, 'iphone-komfort');
    await close(page);
  }
  {
    const page = await open(browser, PC, { theme: 'light' });
    await screens(page, 'pc');
    const active = (await (await page.request.get('/api/workouts/active')).json()) as { id: string } | null;
    if (active) await page.request.delete(`/api/workouts/${active.id}`, { headers: CSRF_HEADERS });
    await close(page);
  }
  // Inscription (déconnecté) : langue du navigateur (de-CH).
  for (const [name, device] of [
    ['iphone', IPHONE],
    ['pc', PC],
  ] as const) {
    const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'dark', locale: 'de-CH', timezoneId: 'Europe/Zurich' });
    const page = await ctx.newPage();
    await page.goto('/inscription');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await snap(page, `${name}-10-registrierung`);
    await page.goto('/connexion');
    await snap(page, `${name}-11-anmeldung`);
    await ctx.close();
  }
  writeFileSync(join(DIR!, 'debordements.json'), JSON.stringify(overflows, null, 2));
  console.log(JSON.stringify(overflows, null, 2));
});
