import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://127.0.0.1:${PORT}`;

/**
 * E2E FitWebApp au format iPhone, contre le build de production (server/dist + web/dist).
 * Prérequis : `npm run build` à la racine.
 *
 * - projet « iphone » : viewport/UA/tactile de l'iPhone 14, moteur Chromium (seul navigateur installé en CI) ;
 * - projet « iphone-webkit » : même appareil avec WebKit, activé par E2E_WEBKIT=1
 *   (nécessite `npx playwright install webkit`).
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1, // une seule base SQLite partagée par le serveur
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 30_000,
  expect: { timeout: 7_000 },
  use: {
    baseURL: BASE_URL,
    locale: 'fr-CH',
    timezoneId: 'Europe/Zurich',
    trace: 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'iphone',
      use: { ...devices['iPhone 14'], browserName: 'chromium' },
    },
    ...(process.env.E2E_WEBKIT === '1'
      ? [{ name: 'iphone-webkit', use: { ...devices['iPhone 14'], browserName: 'webkit' as const } }]
      : []),
  ],
  webServer: {
    command: 'node scripts/start-server.mjs',
    env: { E2E_PORT: String(PORT) },
    url: `${BASE_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    // SIGTERM (et non SIGKILL) : le script supprime le DATA_DIR temporaire à l'arrêt.
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    stdout: 'pipe',
    stderr: 'pipe',
  },
});
