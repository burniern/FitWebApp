import { devices, expect, test, type ConsoleMessage, type Page } from '@playwright/test';
import { CSRF_HEADERS, daysAgoISO, login } from './helpers';

/**
 * Phase 6 : robustesse. Hors ligne sur chaque onglet (messages français, jamais de page blanche),
 * filet de sécurité React (ErrorBoundary), en-têtes de sécurité et CSP compatible avec l'application.
 */
test.describe.configure({ mode: 'serial' });

// Caméra simulée : configurée pour le projet Chromium dans playwright.config.ts (drapeaux propres à Chromium).

const TABS = [
  { id: 'nav-today', path: '/', title: "Aujourd'hui" },
  { id: 'nav-journal', path: '/journal', title: null }, // en-tête = sélecteur de date
  { id: 'nav-training', path: '/entrainement', title: 'Entraînement' },
  { id: 'nav-progress', path: '/progres', title: 'Progrès' },
  { id: 'nav-profile', path: '/profil', title: 'Profil' },
] as const;

/** Textes techniques (anglais) qui ne doivent jamais atteindre l'utilisateur. */
const TECHNICAL = /Failed to fetch|NetworkError|TypeError|undefined|Load failed|Unexpected|Error:/;

const nav = (page: Page) => page.getByRole('navigation', { name: 'Navigation principale' });

async function waitForServiceWorker(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // Contrôle effectif de la page (clients.claim) : sinon un rechargement hors ligne échouerait.
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)), { timeout: 15_000 }).toBe(true);
}

test.describe('Robustesse', () => {
  test('en-têtes de sécurité présents sur le frontend, l’API et les fichiers', async ({ request }) => {
    for (const url of ['/', '/journal', '/api/health', '/api/profile', '/manifest.webmanifest']) {
      const res = await request.get(url);
      const h = res.headers();
      expect(h['x-content-type-options'], url).toBe('nosniff');
      expect(h['referrer-policy'], url).toBe('same-origin');
      expect(h['x-frame-options'], url).toBe('DENY');
      const csp = h['content-security-policy'] ?? '';
      expect(csp, url).toContain("default-src 'self'");
      expect(csp, url).toContain("script-src 'self'");
      expect(csp, url).toContain("media-src 'self' blob:");
      expect(csp, url).toContain("frame-ancestors 'none'");
    }
    // Pas de fuite d'information dans les erreurs API.
    const unauth = await request.get('/api/profile');
    expect(unauth.status()).toBe(401);
    expect(await unauth.json()).toEqual({
      error: { code: 'UNAUTHORIZED', message: 'Session absente ou expirée. Veuillez vous reconnecter.', key: 'session_expired' },
    });
  });

  test('hors ligne après chargement, sur chaque onglet : messages français, navigation conservée', async ({ page, context }) => {
    await login(page);
    await waitForServiceWorker(page);

    for (const tab of TABS) {
      await context.setOffline(false);
      await page.goto(tab.path);
      await expect(nav(page)).toBeVisible();
      await page.waitForLoadState('networkidle');

      await context.setOffline(true);
      await expect(page.getByTestId('offline-banner')).toBeVisible();
      await expect(page.getByTestId('offline-banner')).toHaveText(/Hors ligne/);

      // Rechargement hors ligne : l'app shell vient du service worker, les données échouent proprement.
      await page.reload();
      await expect(nav(page), tab.path).toBeVisible();
      await expect(page.getByTestId('offline-banner')).toBeVisible();
      if (tab.title) await expect(page.getByRole('heading', { level: 1, name: tab.title })).toBeVisible();
      await expect(page.getByText('Pas de connexion réseau').first(), tab.path).toBeVisible();
      await expect(page.getByRole('button', { name: 'Réessayer' }).first()).toBeVisible();
      await expect(page.getByTestId('error-boundary')).toHaveCount(0);
      const text = await page.locator('body').innerText();
      expect(text.trim().length).toBeGreaterThan(50);
      expect(text, tab.path).not.toMatch(TECHNICAL);

      // Le titre de la page n'est pas masqué par le bandeau.
      if (tab.title) {
        // En haut de page : un bandeau collant recouvre normalement le contenu défilé (position de défilement restaurée après rechargement).
        await page.evaluate(() => window.scrollTo(0, 0));
        // Mesure répétée jusqu'à stabilisation de la mise en page (bandeau inséré après le chargement).
        await expect
          .poll(async () => {
            const banner = await page.getByTestId('offline-banner').boundingBox();
            const heading = await page.getByRole('heading', { level: 1, name: tab.title }).boundingBox();
            if (!banner || !heading) return -1;
            return heading.y - (banner.y + banner.height - 1);
          }, { message: `titre masqué par le bandeau sur ${tab.path}` })
          .toBeGreaterThanOrEqual(0);
      }
    }

    // Navigation entre onglets toujours possible hors ligne (pages chargées à la demande comprises).
    for (const tab of TABS) {
      await page.getByTestId(tab.id).click();
      await expect(page.getByTestId(tab.id)).toHaveAttribute('aria-current', 'page');
      await expect(page.getByTestId('error-boundary')).toHaveCount(0);
    }

    // Retour du réseau : « Réessayer » recharge les données.
    await page.getByTestId('nav-today').click();
    await context.setOffline(false);
    await expect(page.getByTestId('offline-banner')).toHaveCount(0);
    const retry = page.getByRole('button', { name: 'Réessayer' });
    if (await retry.count()) await retry.first().click();
    await expect(page.getByText('kcal restantes')).toBeVisible();
  });

  test('ajout d’eau hors ligne : message d’erreur français, pas de page blanche', async ({ page, context }) => {
    await login(page);
    await page.goto('/journal');
    await expect(page.getByRole('button', { name: 'Ajouter 250 ml d’eau' })).toBeVisible();
    const waterBefore = ((await (await page.request.get(`/api/diary/${daysAgoISO(0)}`)).json()) as { water: unknown[] }).water.length;
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Ajouter 250 ml d’eau' }).click();
    // Échec immédiat et explicite (pas de mise en file silencieuse rejouée au retour du réseau).
    await expect(page.getByText('Pas de connexion réseau').first()).toBeVisible();
    await expect(nav(page)).toBeVisible();
    await context.setOffline(false);
    await page.waitForTimeout(1_000);
    const day = await (await page.request.get(`/api/diary/${daysAgoISO(0)}`)).json();
    expect(day.water).toHaveLength(waterBefore);
  });

  test('page impossible à charger (module indisponible) : message français et bouton « Recharger »', async ({ browser }) => {
    // Contexte sans service worker : le module de la page Progrès ne peut pas venir du précache.
    const { baseURL, locale, timezoneId } = test.info().project.use;
    const context = await browser.newContext({ ...devices['iPhone 14'], baseURL, locale, timezoneId, serviceWorkers: 'block' });
    const page = await context.newPage();
    await login(page);
    await page.route(/\/assets\/ProgressPage-[^/]+\.js$/, (route) => route.abort('internetdisconnected'));
    await page.getByTestId('nav-progress').click();
    const boundary = page.getByTestId('error-boundary');
    await expect(boundary).toBeVisible();
    await expect(boundary).toContainText('Oups, un problème est survenu');
    await expect(boundary).toContainText('Vérifiez votre connexion');
    await expect(boundary.getByRole('button', { name: 'Recharger' })).toBeVisible();
    // La navigation reste utilisable : un autre onglet s'affiche normalement.
    await page.getByTestId('nav-journal').click();
    await expect(boundary).toHaveCount(0);
    await expect(page.getByTestId('journal-add-lunch')).toBeVisible();
    await context.close();
  });
});

test.describe('CSP', () => {
  test('aucune violation CSP ni erreur JavaScript pendant un parcours complet (graphiques, scanner, exercices)', async ({ page, browserName }) => {
    const createdWeights: number[] = [];
    const violations: string[] = [];
    const errors: string[] = [];
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        console.error(`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI}`);
      });
    });
    page.on('console', (m: ConsoleMessage) => {
      const t = m.text();
      if (/CSP-VIOLATION|Content Security Policy|Refused to/i.test(t)) violations.push(t);
    });
    page.on('pageerror', (e) => {
      // WebKit signale comme erreur une requête annulée par une navigation (page.goto pendant un fetch en cours).
      if (browserName === 'webkit' && /due to access control checks/.test(e.message)) return;
      errors.push(e.message);
    });

    await login(page);
    // Deux pesées → courbe recharts.
    for (const [days, kg] of [
      [10, 81.2],
      [3, 80.4],
    ] as const) {
      const res = await page.request.post('/api/weights', { headers: CSRF_HEADERS, data: { date: daysAgoISO(days), weight_kg: kg } });
      expect(res.status()).toBeLessThan(300);
      createdWeights.push(((await res.json()) as { id: number }).id);
    }

    // Journal → ajout → scanner (caméra simulée : ZXing chargé à la demande, flux vidéo en blob/srcObject).
    await page.getByTestId('nav-journal').click();
    await page.getByTestId('journal-add-breakfast').click();
    await page.getByTestId('add-tab-scan').click();
    if (browserName === 'chromium') {
      // Caméra simulée disponible uniquement sous Chromium.
      await expect(page.locator('video')).toBeVisible({ timeout: 10_000 });
      await page.waitForTimeout(1_500); // quelques décodages
    }
    await page.getByTestId('add-tab-search').click();
    await page.getByTestId('food-search-input').fill('pomme');
    await expect(page.getByTestId('food-result').first()).toBeVisible();

    // Progrès : graphique du poids (recharts, styles en ligne via le CSSOM).
    await page.goto('/progres');
    await expect(page.locator('.recharts-surface').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Nutrition' }).click();
    await page.getByRole('tab', { name: 'Records' }).click();

    // Entraînement : bibliothèque d'exercices ; Profil : notifications, à propos.
    await page.goto('/entrainement/exercices');
    await expect(page.getByRole('link').filter({ hasText: 'Abducteurs' }).first()).toBeVisible();
    await page.goto('/profil/notifications');
    await expect(page.getByTestId('reminder-item').first()).toBeVisible();
    await page.goto('/profil/a-propos');
    await page.goto('/');
    await expect(page.getByText('kcal restantes')).toBeVisible();

    // Nettoyage : ces pesées fausseraient les variations attendues par profile.spec.ts.
    for (const id of createdWeights) await page.request.delete(`/api/weights/${id}`, { headers: CSRF_HEADERS });

    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
  });
});
