import { expect, test } from '@playwright/test';
import { completeOnboardingApi, login, loginWithPasswordUi, mainAccount } from './helpers';

test.describe('Authentification', () => {
  test('un visiteur non connecté est redirigé vers /connexion', async ({ page }) => {
    await page.goto('/journal');
    await expect(page).toHaveURL(/\/connexion$/);
    await expect(page.getByRole('heading', { name: 'FitWebApp' })).toBeVisible();
    // Passkey proposée en premier quand le navigateur la prend en charge, sinon formulaire.
    await expect(page.getByTestId('login-passkey').or(page.getByTestId('login-username'))).toBeVisible();
  });

  test('identifiants incorrects → même message, que le compte existe ou non', async ({ page }) => {
    await page.goto('/connexion');
    const usePassword = page.getByTestId('login-use-password');
    await expect(usePassword.or(page.getByTestId('login-username'))).toBeVisible();
    if (await usePassword.isVisible()) await usePassword.click();
    await page.getByTestId('login-username').fill('compte-inexistant');
    await page.getByTestId('login-password').fill('pas-le-bon-mot-de-passe');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toHaveText('Identifiants incorrects.');
    await expect(page).toHaveURL(/\/connexion$/);
  });

  test('champs vides → message en français sans appel réseau', async ({ page }) => {
    await page.goto('/connexion');
    const usePassword = page.getByTestId('login-use-password');
    await expect(usePassword.or(page.getByTestId('login-username'))).toBeVisible();
    if (await usePassword.isVisible()) await usePassword.click();
    let calls = 0;
    page.on('request', (r) => {
      if (r.url().includes('/api/auth/login')) calls += 1;
    });
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toHaveText('Saisissez votre e-mail ou nom d’utilisateur et votre mot de passe.');
    expect(calls).toBe(0);
  });

  test('connexion mot de passe + code TOTP, navigation dans les 5 onglets, rechargement puis déconnexion', async ({ page, context }) => {
    const account = await mainAccount();
    await loginWithPasswordUi(page, account, 'main');
    const nav = page.getByRole('navigation', { name: 'Navigation principale' });
    await expect(nav.or(page.getByTestId('onb-next'))).toBeVisible();
    if (/\/bienvenue$/.test(page.url())) {
      // Compte neuf (spec lancée seule) : profil configuré via l'API.
      await completeOnboardingApi(page.request);
      await page.goto('/');
    }
    await expect(nav).toBeVisible();

    // Cookie de session : httpOnly, SameSite=Lax, expiration absolue de 90 jours (HTTP en E2E : « fw_session »).
    const cookie = (await context.cookies()).find((c) => c.name === 'fw_session');
    expect(cookie).toBeDefined();
    expect(cookie!.httpOnly).toBe(true);
    expect(cookie!.sameSite).toBe('Lax');
    const days = (cookie!.expires * 1000 - Date.now()) / (24 * 3600 * 1000);
    expect(days).toBeGreaterThan(89);
    expect(days).toBeLessThanOrEqual(90);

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
    await expect(page.getByTestId('login-passkey').or(page.getByTestId('login-username'))).toBeVisible();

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
