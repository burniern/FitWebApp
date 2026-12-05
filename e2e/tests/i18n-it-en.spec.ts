import { expect, test, type Page } from '@playwright/test';
import type { UserPreferences } from '../../shared/types';
import { baseUrl, CSRF_HEADERS, login } from './helpers';

/**
 * Phase 14 : interface en italien puis en anglais (choix dans les Préférences), écrans clés, formats `Intl`
 * (it-CH, en-GB) et page d'inscription selon la langue du navigateur. Compte propre à la spec (« p14lang ») :
 * la langue est une préférence du compte, remise en français à la fin pour ne pas déteindre sur une relance.
 */
test.describe.configure({ mode: 'serial' });

const ACCOUNT = 'p14lang';

async function setPrefs(page: Page, patch: Partial<UserPreferences>): Promise<void> {
  const res = await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: patch });
  expect(res.status(), await res.text()).toBe(200);
}

async function chooseLanguage(page: Page, lang: 'fr' | 'it' | 'en'): Promise<void> {
  await page.goto('/profil/preferences');
  await expect(page.getByTestId('preferences-page')).toBeVisible();
  await page.getByTestId('pref-locale').selectOption(lang);
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
  await expect
    .poll(async () => ((await (await page.request.get('/api/account/preferences')).json()) as UserPreferences).locale)
    .toBe(lang);
}

test.beforeEach(async ({ page }) => {
  await login(page, { account: ACCOUNT });
  await setPrefs(page, { locale: 'fr', region: 'CH', unit_system: 'metric', energy_unit: 'kcal' });
});

test.afterEach(async ({ page }) => {
  await setPrefs(page, { locale: 'fr', region: 'CH' });
});

test('italien : navigation, Aujourd’hui, Journal, Entraînement, Profil, Préférences et formats it-CH', async ({ page }) => {
  await chooseLanguage(page, 'it');
  await expect(page.getByRole('heading', { name: 'Preferenze', level: 1 })).toBeVisible();
  await expect(page.getByTestId('pref-locale')).toHaveValue('it');

  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'it');
  const nav = page.getByRole('navigation', { name: 'Navigazione principale' });
  await expect(nav).toBeVisible();
  await expect(nav.getByText('Oggi')).toBeVisible();
  await expect(nav.getByText('Diario')).toBeVisible();
  await expect(page.getByTestId('dash-add-meal')).toHaveText(/Aggiungi un pasto/);
  // Objectif de plus de 1000 kcal, rien de mangé. Groupement des milliers en it-CH selon les données ICU du moteur :
  // « 2345 » (Chromium) ou « 2’345 » (WebKit, comme Safari iOS) ; jamais d'espace ni de point.
  await expect(page.getByTestId('dash-kcal-remaining')).toHaveText(/^\d[’']?\d{3}$/);

  await page.getByTestId('nav-journal').click();
  await expect(page).toHaveURL(/\/journal$/);
  const meals = page.getByTestId('journal-meals');
  await expect(meals.getByRole('heading', { name: 'Colazione' })).toBeVisible();
  await expect(meals.getByRole('heading', { name: 'Pranzo' })).toBeVisible();
  await expect(meals.getByRole('heading', { name: 'Cena' })).toBeVisible();

  await page.getByTestId('nav-training').click();
  await expect(page.getByRole('heading', { name: 'Allenamento', level: 1 })).toBeVisible();

  await page.getByTestId('nav-profile').click();
  await expect(page.getByText('Esci')).toBeVisible();
  // Aucun libellé français resté visible sur ces écrans.
  await expect(page.getByText('Se déconnecter')).toHaveCount(0);
});

test('anglais : écrans clés, formats en-GB, retour au français', async ({ page }) => {
  await setPrefs(page, { region: 'GB' });
  await chooseLanguage(page, 'en');
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();

  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(page.getByTestId('dash-add-meal')).toHaveText(/Add a meal/);
  // en-GB : séparateur des milliers « , » (« 2,345 »).
  await expect(page.getByTestId('dash-kcal-remaining')).toContainText(/\d,\d{3}/);

  await page.getByTestId('nav-journal').click();
  const meals = page.getByTestId('journal-meals');
  await expect(meals.getByRole('heading', { name: 'Breakfast' })).toBeVisible();
  await expect(meals.getByRole('heading', { name: 'Lunch' })).toBeVisible();
  await expect(meals.getByRole('heading', { name: 'Dinner' })).toBeVisible();

  await page.getByTestId('nav-training').click();
  await expect(page.getByRole('heading', { name: 'Training', level: 1 })).toBeVisible();

  await page.getByTestId('nav-profile').click();
  await expect(page.getByText('Sign out')).toBeVisible();

  await chooseLanguage(page, 'fr');
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
});

test('inscription : langue du navigateur (it-CH puis en-GB) sans compte', async ({ browser }) => {
  for (const [locale, lang, title] of [
    ['it-CH', 'it', /Crea un account|Iscrizione su invito/],
    ['en-GB', 'en', /Create an account|Registration by invitation/],
  ] as const) {
    const ctx = await browser.newContext({ baseURL: baseUrl(), locale, timezoneId: 'Europe/Zurich' });
    const page = await ctx.newPage();
    await page.goto('/inscription');
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await ctx.close();
  }
});
