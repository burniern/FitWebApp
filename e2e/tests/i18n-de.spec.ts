import { expect, test, type Page } from '@playwright/test';
import { CSRF_HEADERS, localISO, login } from './helpers';

/**
 * Phase 14 : l'application en ALLEMAND de Suisse (préférence « de », pays CH). Navigation, Aujourd'hui, Journal,
 * ajout d'aliment, séance, profil et préférences : textes allemands, formats de-CH (séparateur de milliers ’,
 * date en allemand), aucun « ß », aucun reste de français visible. Compte propre (préférences modifiées), remis
 * en français à la fin (l'aide `login` attend la navigation française).
 */
const KEY = 'deutsch';
test.setTimeout(60_000);

async function put(page: Page, url: string, data: unknown): Promise<void> {
  const res = await page.request.put(url, { data, headers: CSRF_HEADERS });
  expect(res.status(), await res.text()).toBeLessThan(300);
}

/** Pas de « ß » ni de mots d'interface français dans le texte visible (hors noms d'exercices du catalogue). */
async function expectGermanOnly(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
  const text = await page.locator('body').innerText();
  expect(text).not.toContain('ß');
  expect(text).not.toMatch(/\b(Ajouter|Enregistrer|Supprimer|Retour|Séance|Repas|Aujourd[’']hui|Entraînement|Progrès|Réglages|Préférences)\b/);
}

test.afterEach(async ({ page }) => {
  const active = await page.request.get('/api/workouts/active');
  if (active.status() === 200) {
    const s = (await active.json()) as { id: string } | null;
    if (s) await page.request.delete(`/api/workouts/${s.id}`, { headers: CSRF_HEADERS });
  }
  await put(page, '/api/account/preferences', { locale: 'fr', region: 'CH' });
});

test('application en allemand : navigation, Aujourd’hui, Journal, séance, profil (de-CH)', async ({ page }) => {
  await login(page, { account: KEY });
  await put(page, '/api/account/preferences', { locale: 'de', region: 'CH', unit_system: 'metric', energy_unit: 'kcal', comfort: false });
  // Entrée de plus de 1000 kcal : séparateur de milliers suisse.
  await page.request.post('/api/diary/entries', {
    data: { date: localISO(new Date()), meal: 'lunch', quantity_g: 400, name: 'Älplermagronen', per100: { kcal: 300, protein_g: 10, carbs_g: 35, fat_g: 12 }, origin: 'manual' },
    headers: CSRF_HEADERS,
  });

  // ── Navigation et Aujourd'hui ──
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.getByRole('navigation', { name: 'Hauptnavigation' })).toBeVisible();
  await expect(page.getByTestId('nav-today')).toContainText('Heute');
  await expect(page.getByTestId('nav-journal')).toContainText('Tagebuch');
  await expect(page.getByTestId('nav-training')).toContainText('Training');
  await expect(page.getByTestId('nav-progress')).toContainText('Fortschritt');
  await expect(page.getByTestId('nav-profile')).toContainText('Profil');
  await expect(page.getByRole('heading', { level: 1, name: 'Heute' })).toBeVisible();
  await expect(page.getByText(/^(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag), \d{1,2}\. \p{L}+$/u).first()).toBeVisible();
  await expect(page.getByText('Mahlzeit hinzufügen').first()).toBeVisible();
  await expectGermanOnly(page);

  // ── Journal ──
  await page.getByTestId('nav-journal').click();
  await expect(page).toHaveURL(/\/journal$/);
  const meals = page.getByTestId('journal-meals');
  for (const meal of ['Frühstück', 'Mittagessen', 'Abendessen', 'Zwischenmahlzeiten']) await expect(meals.getByText(meal, { exact: true })).toBeVisible();
  await expect(page.getByTestId('journal-day-kcal')).toHaveText(/1[’']200/);
  await expect(page.getByText('Älplermagronen')).toBeVisible();
  await expectGermanOnly(page);

  // ── Ajout d'aliment ──
  await page.goto('/journal/ajouter?repas=breakfast');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('zum Frühstück hinzufügen'); // majuscule en CSS
  await expect(page.getByRole('tab', { name: 'Suchen' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Scannen' })).toBeVisible();
  await expectGermanOnly(page);

  // ── Séance ──
  await page.goto('/entrainement');
  await expect(page.getByRole('heading', { level: 1, name: 'Training' })).toBeVisible();
  await page.getByTestId('coach-own-session').click();
  await page.getByTestId('training-start-empty').click();
  await expect(page.getByTestId('session-add-exercise')).toHaveText(/Übung hinzufügen/);
  await expect(page.getByTestId('session-finish')).toHaveText('Beenden');
  await expectGermanOnly(page);

  // ── Profil et préférences ──
  await page.goto('/profil'); // la séance en cours masque la navigation
  await expect(page.getByText('Mein Profil')).toBeVisible();
  await expect(page.getByText('Grösse')).toBeVisible();
  await expectGermanOnly(page);
  await page.goto('/profil/preferences');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  await expect(page.getByText('Komfortmodus')).toBeVisible();
  await expect(page.getByTestId('pref-locale')).toHaveValue('de');
  await expectGermanOnly(page);
});
