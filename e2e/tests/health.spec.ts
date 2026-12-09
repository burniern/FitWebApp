import { readFileSync } from 'node:fs';
import { expect, request as playwrightRequest, test, type Page } from '@playwright/test';
import type { ShortcutToken, WeightEntry, WellbeingDay } from '../../shared/types';
import { baseUrl, confirmIdentity, CSRF_HEADERS, daysAgoISO, localISO, login, mainAccount } from './helpers';

/**
 * Phase 21 « Santé et données » : saisie du bien-être, rapport imprimable, import CSV avec aperçu, export CSV
 * protégé contre l'injection de formules, jeton de Raccourci (création, appel, révocation). Compte propre
 * (« sante ») : les réglages du bien-être et les jetons ne doivent pas déteindre sur les autres specs.
 */
test.describe.configure({ mode: 'serial' });

const ACCOUNT = 'sante';

/** Feuille « Confirmez votre identité » si le serveur la demande (réauthentification récente exigée). */
async function maybeReauth(page: Page): Promise<void> {
  const sheet = page.getByTestId('reauth-sheet');
  if (await sheet.isVisible({ timeout: 2_000 }).catch(() => false)) await confirmIdentity(page, await mainAccount(ACCOUNT), { key: ACCOUNT });
}

async function closeToasts(page: Page): Promise<void> {
  for (const b of await page.getByTestId('toast-dismiss').all()) await b.click().catch(() => undefined);
}

test('bien-être : préférences, saisie rapide en gros boutons, tension, carte Aujourd’hui', async ({ page }) => {
  await login(page, { account: ACCOUNT });
  const today = localISO(new Date());
  // Rejouable (nouvel essai en CI) : réglages remis aux valeurs par défaut, journée du jour effacée.
  await page.request.put('/api/wellbeing/settings', { headers: CSRF_HEADERS, data: { enabled: true, vitals_enabled: false, today_card: false } });
  await page.request.put('/api/wellbeing/day', {
    headers: CSRF_HEADERS,
    data: { date: today, sleep_min: null, sleep_quality: null, steps: null, energy: null, mood: null, resting_hr: null },
  });

  // Par défaut : bien-être activé, tension et carte désactivées.
  await page.goto('/profil/preferences');
  const vitals = page.getByTestId('pref-wellbeing-vitals_enabled');
  await vitals.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('pref-wellbeing-enabled')).toHaveAttribute('aria-checked', 'true');
  await expect(vitals).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('pref-wellbeing-today_card')).toHaveAttribute('aria-checked', 'false');
  await vitals.click();
  await expect(vitals).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('pref-wellbeing-today_card').click();
  await expect(page.getByTestId('pref-wellbeing-today_card')).toHaveAttribute('aria-checked', 'true');

  // Progrès › Bien-être.
  await page.goto('/progres?onglet=bien-etre');
  const form = page.getByTestId('wellbeing-form');
  await expect(form).toBeVisible();
  await form.getByTestId('wellbeing-sleep-h').fill('7');
  await form.getByTestId('wellbeing-sleep-m').fill('30');
  await form.getByTestId('scale-sleep_quality-4').click();
  await form.getByTestId('scale-energy-4').click();
  await form.getByTestId('scale-mood-5').click();
  // Cible tactile ≥ 48 px.
  const box = await form.getByTestId('scale-energy-4').boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
  await form.getByTestId('wellbeing-steps').fill('8500');
  await form.getByTestId('wellbeing-hr').fill('58');
  await form.getByTestId('wellbeing-save').click();
  await expect(page.getByText(/Bien-être enregistré pour le/)).toBeVisible();
  const days = (await (await page.request.get(`/api/wellbeing?from=${today}&to=${today}`)).json()) as WellbeingDay[];
  expect(days).toEqual([{ date: today, sleep_min: 450, sleep_quality: 4, steps: 8500, energy: 4, mood: 5, resting_hr: 58 }]);

  // Tension : plusieurs mesures par jour, diastolique < systolique.
  const bp = page.getByTestId('bp-card');
  await bp.getByTestId('bp-sys').fill('128');
  await bp.getByTestId('bp-dia').fill('82');
  await bp.getByTestId('bp-pulse').fill('64');
  await bp.getByTestId('bp-save').click();
  await expect(bp.getByTestId('bp-list')).toContainText('128/82');
  await expect(page.getByTestId('health-reference')).toContainText('parlez-en à votre médecin');

  // Carte compacte d'Aujourd'hui : énergie déjà choisie, humeur modifiable en un appui.
  await page.goto('/');
  const card = page.getByTestId('today-wellbeing');
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByTestId('scale-energy-4')).toHaveAttribute('aria-checked', 'true');
  await card.getByTestId('scale-mood-3').click();
  await expect(card.getByTestId('scale-mood-3')).toHaveAttribute('aria-checked', 'true');
  await expect
    .poll(async () => ((await (await page.request.get(`/api/wellbeing?from=${today}&to=${today}`)).json()) as WellbeingDay[])[0]?.mood)
    .toBe(3);
});

test('Progrès : 7 onglets sur une ligne défilante à 390 px, onglet actif visible, sans défilement horizontal de la page', async ({ page }) => {
  await login(page, { account: ACCOUNT });
  await page.request.put('/api/wellbeing/settings', { headers: CSRF_HEADERS, data: { enabled: true, vitals_enabled: false, today_card: false } });
  await page.goto('/progres?onglet=bien-etre');
  const list = page.getByRole('tablist').first();
  await expect(page.getByTestId('progress-tab-bien-etre')).toHaveAttribute('aria-selected', 'true');
  const m = await list.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const tabs = Array.from(el.querySelectorAll<HTMLElement>('[role="tab"]')).map((t) => {
      const r = t.getBoundingClientRect();
      return { top: Math.round(r.top), left: r.left, right: r.right, height: r.height, selected: t.getAttribute('aria-selected') === 'true' };
    });
    return {
      tabs,
      left: box.left,
      right: box.right,
      overflow: el.scrollWidth > el.clientWidth,
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      scrollbar: getComputedStyle(el).scrollbarWidth,
    };
  });
  expect(m.tabs).toHaveLength(7);
  expect(new Set(m.tabs.map((t) => t.top)).size).toBe(1); // une seule ligne
  expect(m.overflow).toBe(true); // la ligne défile
  expect(m.pageOverflow).toBe(false); // la page, elle, ne défile pas horizontalement
  expect(m.scrollbar).toBe('none');
  for (const t of m.tabs) expect(t.height).toBeGreaterThanOrEqual(48);
  const active = m.tabs.find((t) => t.selected)!;
  expect(active.left).toBeGreaterThanOrEqual(m.left - 1);
  expect(active.right).toBeLessThanOrEqual(m.right + 1);
  // Clavier : Début ramène le premier onglet en vue et le sélectionne.
  await page.getByTestId('progress-tab-bien-etre').focus();
  await page.keyboard.press('Home');
  await expect(page.getByTestId('progress-tab-poids')).toBeFocused();
  await expect(page).toHaveURL(/\/progres$/);
  await expect.poll(() => list.evaluate((el) => el.scrollLeft)).toBe(0);
});

test('rapport imprimable : période, sections, feuille à imprimer (CSS print)', async ({ page }) => {
  await login(page, { account: ACCOUNT });
  // Indépendant de l'ordre des tests : sections bien-être et tension proposées seulement si le suivi est activé.
  await page.request.put('/api/wellbeing/settings', { headers: CSRF_HEADERS, data: { enabled: true, vitals_enabled: true, today_card: true } });
  await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: daysAgoISO(10), weight_kg: 74.2 } });
  await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: daysAgoISO(1), weight_kg: 73.4 } });

  await page.goto('/profil');
  await page.getByTestId('profile-report').click();
  await expect(page).toHaveURL(/\/profil\/rapport$/);
  await page.getByTestId('report-preset-30').click();
  await page.getByTestId('report-section-wellbeing').click();
  await page.getByTestId('report-section-vitals').click();
  await page.getByTestId('report-open').click();
  await expect(page).toHaveURL(/\/rapport\?from=.*sections=weight%2Cnutrition%2Ctraining%2Cwellbeing%2Cvitals/);
  const sheet = page.getByTestId('report-sheet');
  await expect(sheet).toContainText('Rapport de suivi personnel');
  await expect(sheet).toContainText('Testeur sante');
  await expect(sheet).toContainText('74,2 kg');
  await expect(sheet).toContainText('Bien-être');
  await expect(sheet).toContainText('128/82');
  await expect(page.getByTestId('report-print')).toHaveText('Imprimer / Enregistrer en PDF');

  // Impression : barre d'outils masquée, feuille blanche ; ni navigation ni en-tête de l'application.
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('report-print')).toBeHidden();
  await expect(sheet).toBeVisible();
  expect(await sheet.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0);
  await page.emulateMedia({ media: 'screen' });
});

test('import CSV avec aperçu (doublons, erreurs par ligne) puis export protégé contre les formules', async ({ page }) => {
  await login(page, { account: ACCOUNT });
  const d1 = daysAgoISO(40);
  const d2 = daysAgoISO(39);
  // Rejouable sur la même base (nouvel essai en CI, exécution répétée) : état de départ remis à l'identique avant
  // l'aperçu — poids importés lors d'un essai précédent supprimés, pesée « déjà présente » (re)créée.
  const before = (await (await page.request.get('/api/weights')).json()) as WeightEntry[];
  for (const w of before.filter((x) => x.date === d1 || x.date === d2 || x.date === daysAgoISO(38))) {
    expect((await page.request.delete(`/api/weights/${w.id}`, { headers: CSRF_HEADERS })).status()).toBe(204);
  }
  await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: daysAgoISO(1), weight_kg: 73.4 } });
  const csv = [
    'date;weight_kg;note',
    `${d1};75,1;=1+2`,
    `${d2};74,9;`,
    `${daysAgoISO(1)};73,4;`, // déjà présente (test précédent)
    `${daysAgoISO(38)};999;`, // hors limites
  ].join('\r\n');
  await page.goto('/profil/donnees');
  const card = page.getByTestId('import-card');
  await card.getByTestId('import-source-csv').click();
  await card.getByTestId('import-kind').selectOption('weights');
  await card.getByTestId('import-file').setInputFiles({ name: 'poids.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  const preview = card.getByTestId('import-preview');
  await expect(preview).toBeVisible();
  await expect(preview.getByTestId('import-count-weights')).toContainText(/Poids\s*3\s*2\s*1/);
  await expect(preview.getByTestId('import-line-errors')).toContainText('Ligne 5');
  await expect(card.getByTestId('import-commit')).toHaveText('Importer 2 lignes');
  await card.getByTestId('import-commit').click();
  await expect(card.getByTestId('import-result')).toContainText('Ajoutées : 2');
  const weights = (await (await page.request.get('/api/weights')).json()) as WeightEntry[];
  expect(weights.find((w) => w.date === d1)).toMatchObject({ weight_kg: 75.1, note: '=1+2' });

  // Export CSV des poids : la note « =1+2 » sort neutralisée (« '=1+2 »).
  await closeToasts(page);
  const exportCard = page.getByTestId('export-card');
  await exportCard.getByTestId('export-period-all').click();
  const downloading = page.waitForEvent('download');
  await exportCard.getByTestId('export-weights').click();
  await maybeReauth(page);
  const download = await downloading;
  expect(download.suggestedFilename()).toMatch(/^fitwebapp-weights-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = readFileSync((await download.path())!, 'utf8');
  expect(text.charCodeAt(0)).toBe(0xfeff);
  expect(text).toContain('date;weight_kg;note');
  expect(text).toContain(`${d1};75,1;'=1+2`);
});

test('Raccourcis : jeton affiché une fois, appel sans cookie, portée limitée, révocation', async ({ page }) => {
  await login(page, { account: ACCOUNT });
  await page.goto('/profil/raccourcis');
  await expect(page.getByTestId('shortcut-guide')).toContainText('Obtenir le contenu de l’URL');
  await expect(page.getByTestId('guide-url')).toHaveText(`${baseUrl()}/api/shortcuts/water`);

  await page.getByTestId('token-name').fill('iPhone – eau');
  await page.getByTestId('token-expiry-30').click();
  await page.getByTestId('token-create-submit').click();
  await maybeReauth(page);
  const value = (await page.getByTestId('token-value').textContent())!.trim();
  expect(value).toMatch(/^fwa_[A-Za-z0-9_-]{43}$/);
  await page.getByTestId('token-done').click();
  await expect(page.getByTestId('token-value')).toHaveCount(0);
  const list = (await (await page.request.get('/api/shortcut-tokens')).json()) as ShortcutToken[];
  const token = list.find((t) => t.name === 'iPhone – eau')!;
  expect(JSON.stringify(list)).not.toContain(value); // jamais relu

  // Appel du Raccourci : en-tête Authorization seul, aucun cookie.
  const phone = await playwrightRequest.newContext({ baseURL: baseUrl() });
  const auth = { Authorization: `Bearer ${value}` };
  const water = await phone.post('/api/shortcuts/water', { headers: auth, data: { ml: 250 } });
  expect(water.status(), await water.text()).toBe(200);
  expect(await water.json()).toEqual({ ok: true, message: expect.stringMatching(/250 ml d’eau ajoutés/) });
  // Portée « eau » seulement ; jamais de lecture ni d'autre route.
  expect((await phone.post('/api/shortcuts/weight', { headers: auth, data: { kg: 72 } })).status()).toBe(403);
  expect((await phone.get('/api/weights', { headers: auth })).status()).toBe(401);
  expect((await phone.get('/api/shortcut-tokens', { headers: auth })).status()).toBe(401);

  await page.reload();
  await expect(page.getByTestId(`token-${token.id}`)).toContainText('Dernière utilisation');
  await page.getByTestId(`token-revoke-${token.id}`).click();
  await page.getByTestId('confirm-delete').click();
  await expect(page.getByTestId(`token-${token.id}`).getByTestId('token-status')).toHaveText('Révoqué');
  expect((await phone.post('/api/shortcuts/water', { headers: auth, data: { ml: 250 } })).status()).toBe(401);
  await phone.dispose();
});
