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
 * - projets « tablette » (820 × 1180) et « bureau » (1440 × 900), Chromium : navigation responsive (+ mode salle
 *   sur tablette, phase 13), ports E2E_PORT + 2 et + 3.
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
  /** Specs exécutées (par défaut : toutes). */
  testMatch?: RegExp;
  /** Appareil simulé (par défaut : iPhone 14). */
  device?: PlaywrightTestConfig['use'];
  /** Specs ignorées. */
  testIgnore?: RegExp | RegExp[];
  /** Variables d'environnement propres au serveur de ce projet. */
  env?: Record<string, string>;
}

/**
 * Tablette (820 × 1180, rail de navigation) et bureau (1440 × 900, barre latérale) : specs de mise en page
 * responsive seulement (phase 12), chacune avec son serveur (ports E2E_PORT + 2 et + 3).
 */
const TABLET: PlaywrightTestConfig['use'] = {
  ...devices['iPad (gen 7)'],
  viewport: { width: 820, height: 1180 },
};
const DESKTOP: PlaywrightTestConfig['use'] = {
  ...devices['Desktop Chrome'],
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
};
const RESPONSIVE_SPECS = /navigation\.spec\.ts/;
/** Tablette : en plus, le mode salle de la séance en cours (phase 13 : proposé sur tablette, paysage). */
const TABLET_SPECS = /(navigation|gym-mode)\.spec\.ts/;
/**
 * Phase 16 : qualité visible (matrice largeurs × langues × thèmes × confort, axe-core, zoom 200 %, clavier,
 * mouvement réduit). Un seul serveur (port E2E_PORT + 4) ; chaque test crée ses contextes (largeur, langue)
 * lui-même. Projection : sous-ensemble par défaut, matrice complète avec E2E_MATRIX=full (voir tests/qualite/).
 */
const QUALITY_SPECS = /qualite\/.*\.spec\.ts/;
/**
 * Phase 19 : mémoire des corrections photo avec une IA SIMULÉE (faux service Anthropic local, voir
 * scripts/fake-anthropic.mjs). Serveur dédié (port E2E_PORT + 5) : les autres projets restent sans clé IA.
 */
const AI_SPECS = /phase19-ia\.spec\.ts/;

const targets: Target[] = [
  { name: 'iphone', port: PORT, browserName: 'chromium', testIgnore: [QUALITY_SPECS, AI_SPECS] },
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
          testIgnore: [QUALITY_SPECS, AI_SPECS],
        },
      ]
    : []),
  { name: 'tablette', port: PORT + 2, browserName: 'chromium', testMatch: TABLET_SPECS, device: TABLET },
  { name: 'bureau', port: PORT + 3, browserName: 'chromium', testMatch: RESPONSIVE_SPECS, device: DESKTOP },
  { name: 'qualite', port: PORT + 4, browserName: 'chromium', testMatch: QUALITY_SPECS, device: DESKTOP },
  { name: 'ia', port: PORT + 5, browserName: 'chromium', testMatch: AI_SPECS, env: { E2E_FAKE_AI: '1' } },
];

const webServer: NonNullable<PlaywrightTestConfig['webServer']> = targets.map((t) => ({
  command: 'node scripts/start-server.mjs',
  env: { E2E_PORT: String(t.port), ...(t.env ?? {}) },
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
    ...(t.testMatch ? { testMatch: t.testMatch } : {}),
    ...(t.testIgnore ? { testIgnore: t.testIgnore } : {}),
    use: {
      ...(t.device ?? devices['iPhone 14']),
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
