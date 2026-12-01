import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'e2e-secret';

/** Connexion via le formulaire ; passe l'écran /bienvenue (profil non configuré en phase 1). */
async function login(page: Page): Promise<void> {
  await page.goto('/connexion');
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  const skip = page.getByTestId('onboarding-skip');
  const nav = page.getByRole('navigation', { name: 'Navigation principale' });
  await expect(skip.or(nav)).toBeVisible();
  if (await skip.isVisible()) {
    await expect(page).toHaveURL(/\/bienvenue$/);
    await skip.click();
  }
  await expect(nav).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
}

test.describe('Authentification', () => {
  test('un visiteur non connecté est redirigé vers /connexion', async ({ page }) => {
    await page.goto('/journal');
    await expect(page).toHaveURL(/\/connexion$/);
    await expect(page.getByRole('heading', { name: 'FitWebApp' })).toBeVisible();
    await expect(page.getByLabel('Mot de passe')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  });

  test('mauvais mot de passe → message d’erreur en français', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByTestId('login-password').fill('pas-le-bon');
    await page.getByTestId('login-submit').click();
    await expect(page.getByRole('alert')).toHaveText('Mot de passe incorrect.');
    await expect(page).toHaveURL(/\/connexion$/);
  });

  test('mot de passe vide → message en français sans appel réseau', async ({ page }) => {
    await page.goto('/connexion');
    await page.getByTestId('login-submit').click();
    await expect(page.getByRole('alert')).toHaveText('Saisissez votre mot de passe.');
  });

  test('connexion, navigation dans les 5 onglets, rechargement puis déconnexion', async ({ page, context }) => {
    await login(page);

    // Cookie de session : httpOnly, SameSite=Lax, longue durée.
    const cookie = (await context.cookies()).find((c) => c.name === 'fw_session');
    expect(cookie).toBeDefined();
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
    expect(cookie!.expires * 1000 - Date.now()).toBeGreaterThan(170 * 24 * 3600 * 1000);

    const tabs = [
      { id: 'nav-journal', path: '/journal', title: 'Journal' },
      { id: 'nav-training', path: '/entrainement', title: 'Entraînement' },
      { id: 'nav-progress', path: '/progres', title: 'Progrès' },
      { id: 'nav-profile', path: '/profil', title: 'Profil' },
      { id: 'nav-today', path: '/', title: "Aujourd'hui" },
    ];
    for (const tab of tabs) {
      await page.getByTestId(tab.id).click();
      await expect(page).toHaveURL(new RegExp(`${tab.path === '/' ? '/' : tab.path}$`));
      await expect(page.getByRole('heading', { level: 1, name: tab.title })).toBeVisible();
      await expect(page.getByTestId(tab.id)).toHaveAttribute('aria-current', 'page');
    }

    // Rechargement : toujours connecté (cookie persistant), on reste sur la page.
    await page.getByTestId('nav-progress').click();
    await page.reload();
    await expect(page).toHaveURL(/\/progres$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Progrès' })).toBeVisible();

    // Déconnexion depuis le profil → retour à /connexion, session invalidée.
    await page.getByTestId('nav-profile').click();
    await page.getByTestId('logout').click();
    await expect(page).toHaveURL(/\/connexion$/);
    await expect(page.getByTestId('login-password')).toBeVisible();

    const me = await page.request.get('/api/auth/me');
    expect(me.status()).toBe(401);
    await page.goto('/profil');
    await expect(page).toHaveURL(/\/connexion$/);
  });

  test('l’API et les médias refusent les requêtes sans session (401 en français)', async ({ request }) => {
    for (const url of ['/api/auth/me', '/api/exercises', '/media/exercises/x/0.jpg']) {
      const res = await request.get(url);
      expect(res.status(), url).toBe(401);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe('UNAUTHORIZED');
      expect(body.error.message).toMatch(/Session absente ou expirée/);
    }
    const health = await request.get('/api/health');
    expect(health.ok()).toBe(true);
  });
});

test.describe('PWA', () => {
  test('manifest.webmanifest accessible et en français', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-cache');
    const manifest = (await res.json()) as Record<string, unknown>;
    expect(manifest.lang).toBe('fr');
    expect(manifest.name).toBe('FitWebApp');
    expect(manifest.description).toBe('Suivi fitness et nutrition');
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(Array.isArray(manifest.icons) && manifest.icons.length).toBeGreaterThanOrEqual(2);
  });

  test('en-têtes iOS (apple-mobile-web-app-*) et manifeste liés dans la page', async ({ page }) => {
    await page.goto('/connexion');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
      'content',
      'black-translucent',
    );
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'Fit');
    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute('href', '/apple-touch-icon.png');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', /manifest\.webmanifest$/);
    await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
  });

  test('le service worker et index.html ne sont jamais mis en cache HTTP', async ({ request }) => {
    for (const url of ['/sw.js', '/', '/connexion']) {
      const res = await request.get(url);
      expect(res.status(), url).toBe(200);
      expect(res.headers()['cache-control'], url).toBe('no-cache');
    }
  });

  test('le service worker ne met pas en cache les réponses d’API authentifiées', async ({ page }) => {
    await login(page);
    // Attendre que le service worker contrôle la page, puis générer du trafic API.
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await page.reload();
    await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
    await page.getByTestId('nav-profile').click();
    await expect(page.getByText(/version/)).toBeVisible();

    const cachedApiUrls = await page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const req of await cache.keys()) urls.push(new URL(req.url).pathname);
      }
      return urls.filter((p) => p.startsWith('/api/') && !p.startsWith('/api/exercises'));
    });
    expect(cachedApiUrls).toEqual([]);
  });
});
