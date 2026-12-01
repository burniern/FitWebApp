import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const WEBKIT = process.env.E2E_WEBKIT === '1';

/**
 * E2E FitWebApp au format iPhone, contre le build de production (server/dist + web/dist).
 * Prérequis : `npm run build` à la racine.
 *
 * - projet « iphone » : viewport/UA/tactile de l'iPhone 14, moteur Chromium (port E2E_PORT, 3100 par défaut) ;
 * - projet « iphone-webkit » : même appareil avec WebKit (moteur de Safari), activé par E2E_WEBKIT=1
 *   (nécessite `npx playwright install --with-deps webkit`), sur le port E2E_PORT + 1.
 *
 * Chaque projet a SON serveur et SA base SQLite vierge : les specs sont écrites pour une base neuve
 * (onboarding, « Aucune mensuration », programme non activé…) et ne peuvent pas partager l'état
 * laissé par l'autre navigateur.
 */

interface Target {
  name: string;
  port: number;
  browserName: 'chromium' | 'webkit';
  /** Tests exclus pour ce navigateur (limites de l'environnement de test, pas de l'app). */
  grepInvert?: RegExp;
}

const targets: Target[] = [
  { name: 'iphone', port: PORT, browserName: 'chromium' },
  ...(WEBKIT
    ? [
        {
          name: 'iphone-webkit',
          port: PORT + 1,
          browserName: 'webkit' as const,
          // Playwright WebKit (Linux, sans interface) : `page.reload()` après `context.setOffline(true)`
          // échoue avec « WebKit encountered an internal error ». Le test « séance hors ligne + rechargement »
          // est donc exclu sous WebKit, ainsi que le test suivant du même fichier (mode série) qui dépend
          // de la séance qu'il crée. À remplacer par un `test.skip(browserName === 'webkit', …)` ciblé
          // sur la seule étape hors ligne dans la spec.
          grepInvert: /hors ligne \+ rechargement|seconde séance avec une charge supérieure|hors ligne après chargement/,
        },
      ]
    : []),
];

const webServer: NonNullable<PlaywrightTestConfig['webServer']> = targets.map((t) => ({
  command: 'node scripts/start-server.mjs',
  env: { E2E_PORT: String(t.port) },
  url: `http://127.0.0.1:${t.port}/api/health`,
  reuseExistingServer: false,
  timeout: 60_000,
  // SIGTERM (et non SIGKILL) : le script supprime le DATA_DIR temporaire à l'arrêt.
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
  stdout: 'pipe' as const,
  stderr: 'pipe' as const,
}));

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1, // une base SQLite par serveur, specs en série
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    locale: 'fr-CH',
    timezoneId: 'Europe/Zurich',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: targets.map((t) => ({
    name: t.name,
    ...(t.grepInvert ? { grepInvert: t.grepInvert } : {}),
    use: {
      ...devices['iPhone 14'],
      browserName: t.browserName,
      // « localhost » (et non 127.0.0.1) : WebAuthn exige un contexte sécurisé dont le RP ID est PUBLIC_URL.
      baseURL: `http://localhost:${t.port}`,
      // Caméra simulée (scanner ZXing) : drapeaux propres à Chromium.
      ...(t.browserName === 'chromium'
        ? {
            launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
            permissions: ['camera'],
          }
        : {}),
    },
  })),
  webServer,
});
