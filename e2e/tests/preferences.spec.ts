import { expect, test, type Page } from '@playwright/test';
import type { UserPreferences, WeightEntry } from '../../shared/types';
import { baseUrl, CSRF_HEADERS, loadAccount, login, newIphoneContext } from './helpers';

/**
 * Phase 12 : préférences d'affichage (docs/LANCEMENT_PUBLIC.md) — thème clair/sombre/automatique, mode « grand
 * confort », langue, noms des repas (pays, personnalisation), fuseau horaire de l'utilisateur. Compte propre à la
 * spec (« prefs ») : les préférences sont globales au compte et ne doivent pas déteindre sur les autres specs.
 */
test.describe.configure({ mode: 'serial' });

const ACCOUNT = 'prefs';

/** Jetons de fond (web/src/theme/tokens.ts) : clair #F4F5F7, sombre #0B0D10, clair + contraste élevé #FFFFFF. */
const BG_LIGHT = 'rgb(244, 245, 247)';
const BG_DARK = 'rgb(11, 13, 16)';
const BG_LIGHT_HIGH_CONTRAST = 'rgb(255, 255, 255)';

const bodyBackground = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const htmlData = (page: Page, key: 'theme' | 'comfort') => page.evaluate((k) => document.documentElement.dataset[k], key);

async function serverPreferences(page: Page): Promise<UserPreferences> {
  const res = await page.request.get('/api/account/preferences');
  expect(res.status()).toBe(200);
  return (await res.json()) as UserPreferences;
}

/** Remet les préférences du compte à des valeurs connues (API), puis recharge l'application. */
async function resetPreferences(page: Page, patch: Partial<UserPreferences> = {}): Promise<void> {
  const res = await page.request.put('/api/account/preferences', {
    headers: CSRF_HEADERS,
    data: {
      locale: 'fr',
      region: 'CH',
      timezone: 'Europe/Zurich',
      theme: 'dark',
      comfort: false,
      unit_system: 'metric',
      energy_unit: 'kcal',
      meals: [
        { key: 'breakfast', label: null, enabled: true, share: 0.25 },
        { key: 'lunch', label: null, enabled: true, share: 0.35 },
        { key: 'dinner', label: null, enabled: true, share: 0.3 },
        { key: 'snack', label: null, enabled: true, share: 0.1 },
      ],
      ...patch,
    },
  });
  expect(res.status(), await res.text()).toBe(200);
}

async function openPreferences(page: Page): Promise<void> {
  await page.goto('/profil/preferences');
  await expect(page.getByTestId('preferences-page')).toBeVisible();
}

/** Date 'YYYY-MM-DD' d'un instant dans un fuseau donné. */
const dayIn = (timeZone: string, at = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);

test.beforeEach(async ({ page }) => {
  await login(page, { account: ACCOUNT });
  await resetPreferences(page);
});

test('thème clair / sombre / automatique : data-theme, fond calculé, persistance après rechargement', async ({ page }) => {
  await openPreferences(page);
  await expect(page.getByTestId('pref-theme-dark')).toHaveAttribute('aria-checked', 'true');
  expect(await htmlData(page, 'theme')).toBe('dark');
  expect(await bodyBackground(page)).toBe(BG_DARK);

  // Clair : appliqué immédiatement, puis enregistré.
  await page.getByTestId('pref-theme-light').click();
  await expect.poll(() => htmlData(page, 'theme')).toBe('light');
  await expect.poll(() => bodyBackground(page)).toBe(BG_LIGHT);
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('light');
  await page.reload();
  await expect(page.getByTestId('preferences-page')).toBeVisible();
  expect(await htmlData(page, 'theme')).toBe('light');
  expect(await bodyBackground(page)).toBe(BG_LIGHT);
  // Barre d'état / barre d'onglets iOS : couleur du thème.
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', /#F4F5F7/i);

  // Automatique : suit le système (clair puis sombre), sans rechargement.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByTestId('pref-theme-auto').click();
  await expect.poll(() => htmlData(page, 'theme')).toBe('light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect.poll(() => htmlData(page, 'theme')).toBe('dark');
  await expect.poll(() => bodyBackground(page)).toBe(BG_DARK);
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('auto');

  // Sombre explicite, même si le système est clair.
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByTestId('pref-theme-dark').click();
  await expect.poll(() => htmlData(page, 'theme')).toBe('dark');
  await expect.poll(async () => (await serverPreferences(page)).theme).toBe('dark');
});

test('autre appareil : le thème et le confort enregistrés s’appliquent dès la connexion', async ({ page, browser }) => {
  await resetPreferences(page, { theme: 'light', comfort: true });
  // Autre iPhone : stockage local vide, même compte (session copiée) → préférences du serveur.
  const other = await newIphoneContext(browser);
  try {
    await other.addCookies([{ name: 'fw_session', value: loadAccount(ACCOUNT)!.session!, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
    const p2 = await other.newPage();
    await p2.emulateMedia({ colorScheme: 'dark' });
    await p2.goto('/');
    await expect(p2.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
    await expect.poll(() => htmlData(p2, 'theme')).toBe('light');
    await expect.poll(() => htmlData(p2, 'comfort')).toBe('true');
    await expect.poll(() => bodyBackground(p2)).toBe(BG_LIGHT_HIGH_CONTRAST);
  } finally {
    await other.close();
  }
});

test('grand confort : texte plus grand, cibles ≥ 56 px, contraste élevé ; retour à la normale', async ({ page }) => {
  await openPreferences(page);
  const bodyFont = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize));
  const normalFont = await bodyFont();
  const tabHeight = async () => (await page.getByTestId('nav-journal').boundingBox())!.height;
  expect(await tabHeight()).toBeGreaterThanOrEqual(48);

  await page.getByTestId('pref-comfort').click();
  await expect.poll(() => htmlData(page, 'comfort')).toBe('true');
  await expect.poll(bodyFont).toBeGreaterThanOrEqual(normalFont * 1.2);
  expect(await page.evaluate(() => document.documentElement.dataset.contrast)).toBe('more');
  // Cibles tactiles : onglets de navigation, boutons et contrôles segmentés ≥ 56 px.
  expect(await tabHeight()).toBeGreaterThanOrEqual(56);
  for (const id of ['pref-theme-light', 'pref-meals-save', 'pref-meal-add', 'pref-region']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.height, id).toBeGreaterThanOrEqual(56);
  }
  await expect.poll(async () => (await serverPreferences(page)).comfort).toBe(true);
  await page.reload();
  await expect(page.getByTestId('preferences-page')).toBeVisible();
  expect(await htmlData(page, 'comfort')).toBe('true');

  await page.getByTestId('pref-comfort').click();
  await expect.poll(() => htmlData(page, 'comfort')).toBe('false');
  await expect.poll(bodyFont).toBe(normalFont);
  await expect.poll(async () => (await serverPreferences(page)).comfort).toBe(false);
});

test('langue : passage à l’anglais (html lang, sélecteur, navigation), persistance, retour au français', async ({ page }) => {
  await openPreferences(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.getByTestId('pref-locale').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('pref-locale')).toHaveValue('en');
  await expect.poll(async () => (await serverPreferences(page)).locale).toBe('en');

  // Après rechargement (et sur l'écran Aujourd'hui) : toujours en anglais, navigation fonctionnelle.
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByTestId('dash-add-meal')).toBeVisible();
  await page.getByTestId('nav-journal').click();
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByTestId('nav-journal')).toHaveAttribute('aria-current', 'page');
  await openPreferences(page);
  await expect(page.getByTestId('pref-locale')).toHaveValue('en');

  await page.getByTestId('pref-locale').selectOption('fr');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect.poll(async () => (await serverPreferences(page)).locale).toBe('fr');
});

test('noms des repas selon le pays : CH « Dîner » à midi et « Souper » le soir ; FR « Déjeuner » et « Dîner »', async ({ page }) => {
  await page.goto('/journal');
  await expect(page.getByTestId('journal-meal-lunch').getByRole('heading')).toHaveText('Dîner');
  await expect(page.getByTestId('journal-meal-dinner').getByRole('heading')).toHaveText('Souper');

  await openPreferences(page);
  await page.getByTestId('pref-region').selectOption('FR');
  await expect.poll(async () => (await serverPreferences(page)).region).toBe('FR');
  // Aperçu dans l'éditeur des repas (nom par défaut en indication).
  await expect(page.getByTestId('pref-meal-lunch-label')).toHaveAttribute('placeholder', 'Déjeuner');
  await page.getByTestId('nav-journal').click();
  await expect(page.getByTestId('journal-meal-breakfast').getByRole('heading')).toHaveText('Petit-déjeuner');
  await expect(page.getByTestId('journal-meal-lunch').getByRole('heading')).toHaveText('Déjeuner');
  await expect(page.getByTestId('journal-meal-dinner').getByRole('heading')).toHaveText('Dîner');
});

test('repas renommés : visibles dans le journal et depuis le tableau de bord, après rechargement', async ({ page }) => {
  const names = { breakfast: 'Matin perso', lunch: 'Midi perso', dinner: 'Soir perso', snack: 'Goûter perso' } as const;
  await openPreferences(page);
  for (const [key, label] of Object.entries(names)) await page.getByTestId(`pref-meal-${key}-label`).fill(label);
  await page.getByTestId('pref-meals-save').click();
  await expect(page.getByText('Repas enregistrés.')).toBeVisible();
  expect((await serverPreferences(page)).meals.map((m) => m.label)).toEqual(Object.values(names));

  await page.reload();
  await page.getByTestId('nav-journal').click();
  for (const [key, label] of Object.entries(names)) {
    await expect(page.getByTestId(`journal-meal-${key}`).getByRole('heading')).toHaveText(label);
  }
  // Tableau de bord → « Ajouter un repas » : le repas proposé (selon l'heure) porte son nom personnalisé.
  await page.getByTestId('nav-today').click();
  await page.getByTestId('dash-add-meal').click();
  await expect(page).toHaveURL(/\/journal\/ajouter\?/);
  await expect(page.locator('header').getByText(/perso · Aujourd'hui/)).toBeVisible();
});

test('fuseau de l’utilisateur : la pesée du jour est datée dans son fuseau, pas dans celui de l’appareil', async ({ page }) => {
  // Appareil à Zurich ; fuseau du compte choisi pour que le « jour » y diffère de celui de Zurich en ce moment
  // (Kiritimati UTC+14 ou Pago Pago UTC−11 : l'un des deux diffère à toute heure).
  const zurich = dayIn('Europe/Zurich');
  const tz = dayIn('Pacific/Kiritimati') !== zurich ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago';
  const expected = dayIn(tz);
  expect(expected).not.toBe(zurich);

  await openPreferences(page);
  await page.getByTestId('pref-timezone').selectOption(tz);
  await expect.poll(async () => (await serverPreferences(page)).timezone).toBe(tz);
  // Le fuseau de l'appareil reste proposé.
  await expect(page.getByTestId('pref-timezone-device')).toBeVisible();

  await page.getByTestId('nav-today').click();
  await page.getByTestId('today-weight-add').click();
  const sheet = page.getByRole('dialog', { name: 'Ajouter une pesée' });
  await expect(sheet.getByTestId('weight-date')).toHaveValue(expected);
  await sheet.getByTestId('weight-input').fill('77,7');
  await sheet.getByTestId('weight-save').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('today-weight')).toHaveText('77,7');

  const weights = (await (await page.request.get('/api/weights')).json()) as WeightEntry[];
  expect(weights.find((w) => w.weight_kg === 77.7)?.date).toBe(expected);
  // Retour au fuseau de l'appareil.
  await openPreferences(page);
  await page.getByTestId('pref-timezone-device').click();
  await expect.poll(async () => (await serverPreferences(page)).timezone).toBe('Europe/Zurich');
});

test('unités : choix impérial + kJ dans les préférences, appliqué tout de suite et enregistré', async ({ page }) => {
  await openPreferences(page);
  await expect(page.getByTestId('pref-units-metric')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('pref-units-imperial').click();
  await page.getByTestId('pref-energy-kj').click();
  await expect.poll(async () => {
    const p = await serverPreferences(page);
    return `${p.unit_system}/${p.energy_unit}`;
  }).toBe('imperial/kj');
  await page.getByTestId('nav-today').click();
  await expect(page.getByTestId('today-weight')).toBeVisible();
  await expect(page.getByText('lb', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/kJ/).first()).toBeVisible();
  await expect(page.getByTestId('water-add-250')).toContainText('fl oz');
  await expect(page.getByText(/\d\s?(kg|kcal|ml)\b/)).toHaveCount(0);
  await resetPreferences(page, { unit_system: 'metric', energy_unit: 'kcal' });
});
