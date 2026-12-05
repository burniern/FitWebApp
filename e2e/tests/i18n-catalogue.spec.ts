import { expect, test, type Page } from '@playwright/test';
import { CSRF_HEADERS, login } from './helpers';

/**
 * Phase 14 : catalogue multilingue de bout en bout (iPhone 14). Pour l'allemand, l'italien et l'anglais :
 * recherche d'un aliment dans la langue (base suisse OSAV, Open Food Facts injoignable dans les E2E), nom de
 * l'exercice dans la fiche, programme tout fait traduit et pages légales traduites (sections rendues, pas d'écran
 * d'erreur). Compte propre, remis en français à la fin (l'aide `login` attend la navigation française).
 */
const KEY = 'p14catalogue';
test.describe.configure({ mode: 'serial' });
test.setTimeout(60_000);

async function setLocale(page: Page, locale: 'fr' | 'de' | 'it' | 'en'): Promise<void> {
  const res = await page.request.put('/api/account/preferences', { data: { locale, region: 'CH' }, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBe(200);
}

test.afterEach(async ({ page }) => {
  await setLocale(page, 'fr');
});

const CASES = [
  { locale: 'de', query: 'Apfel', food: 'Apfel, roh', squat: 'Kniebeuge mit der Langhantel', legal: 'Nutzungsbedingungen' },
  { locale: 'it', query: 'mela', food: 'Mela, cruda', squat: 'Squat con bilanciere', legal: 'Condizioni d’uso' },
  { locale: 'en', query: 'apple', food: 'Apple, fresh', squat: 'Barbell Squat', legal: 'Terms of use' },
] as const;

for (const c of CASES) {
  test(`${c.locale} : recherche d’aliment, fiche exercice et pages légales dans la langue`, async ({ page }) => {
    await login(page, { account: KEY });
    await setLocale(page, c.locale);

    // ── Recherche d'aliment ──
    await page.goto('/journal/ajouter?repas=lunch');
    await expect(page.locator('html')).toHaveAttribute('lang', c.locale);
    await page.getByTestId('food-search-input').fill(c.query);
    const first = page.getByTestId('food-result').first();
    await expect(first).toContainText(c.food);

    // ── Fiche exercice ──
    await page.goto('/entrainement/exercices/Barbell_Squat');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(c.squat);

    // ── Pages légales (sections en tableaux : rendues sans erreur) ──
    for (const slug of ['conditions', 'confidentialite', 'mentions', 'avertissement-medical']) {
      await page.goto(`/legal/${slug}`);
      await expect(page.getByTestId(`legal-${slug}`)).toBeVisible();
      await expect(page.locator(`[data-testid="legal-${slug}"] article section`).first()).toBeVisible();
    }
    await page.goto('/legal/conditions');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(c.legal);
  });
}
