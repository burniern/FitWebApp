import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { devices, expect, test, type Browser, type Page } from '@playwright/test';
import { baseUrl, confirmIdentity, CSRF_HEADERS, login, mainAccount, withServerDb } from './helpers';

/**
 * Captures de la phase 13 (profil, compte, administration, batch) : iPhone et PC, thèmes sombre / clair et
 * mode « grand confort », deviceScaleFactor 2. Exécutée seulement si P13_SCREENS_DIR est défini (hors CI).
 */
const DIR = process.env.P13_SCREENS_DIR ?? null;
const KEY = 'p13screens';

const DEVICES = {
  iphone: { ...devices['iPhone 14'], deviceScaleFactor: 2 },
  pc: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
} as const;
const MODES = [
  { name: 'sombre', theme: 'dark', comfort: false },
  { name: 'clair', theme: 'light', comfort: false },
  { name: 'confort', theme: 'dark', comfort: true },
] as const;

const PAGES: ReadonlyArray<{ name: string; path: string; testId?: string }> = [
  { name: 'profil', path: '/profil' },
  { name: 'objectifs', path: '/profil/objectifs' },
  { name: 'securite', path: '/profil/securite' },
  { name: 'compte', path: '/profil/compte' },
  { name: 'notifications', path: '/profil/notifications' },
  { name: 'cuisine', path: '/profil/cuisine' },
  { name: 'batch', path: '/nutrition/batch' },
  { name: 'batch-nouveau', path: '/nutrition/batch/nouveau' },
  { name: 'bibliotheque', path: '/nutrition/batch/bibliotheque' },
  { name: 'a-propos', path: '/profil/a-propos' },
  { name: 'legal', path: '/legal/confidentialite' },
];

test.skip(!DIR, 'Captures uniquement avec P13_SCREENS_DIR.');
test.setTimeout(600_000);

async function snap(page: Page, file: string) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  await page.screenshot({ path: join(DIR!, `${file}.png`), fullPage: true });
}

async function openContext(browser: Browser, device: keyof typeof DEVICES, theme: 'dark' | 'light') {
  return browser.newContext({ ...DEVICES[device], baseURL: baseUrl(), colorScheme: theme, locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
}

test('captures phase 13', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  const account = await mainAccount(KEY);
  // Accès super admin pour les captures d'administration (base E2E jetable).
  withServerDb((db) => db.prepare("UPDATE users SET role = 'superadmin' WHERE username = ?").run(account.username));

  for (const device of Object.keys(DEVICES) as Array<keyof typeof DEVICES>) {
    // Pages publiques (déconnecté).
    for (const theme of ['dark', 'light'] as const) {
      const ctx = await openContext(browser, device, theme);
      const page = await ctx.newPage();
      for (const p of ['/connexion', '/inscription', '/legal/conditions']) {
        await page.goto(p);
        await snap(page, `${device}-${theme === 'dark' ? 'sombre' : 'clair'}-public${p.replace(/\//g, '-')}`);
      }
      await ctx.close();
    }
    for (const mode of MODES) {
      const ctx = await openContext(browser, device, mode.theme);
      const page = await ctx.newPage();
      await login(page, { account: KEY });
      const r = await page.request.put('/api/account/preferences', {
        data: { theme: mode.theme, comfort: mode.comfort },
        headers: CSRF_HEADERS,
      });
      expect(r.ok()).toBeTruthy();
      for (const p of PAGES) {
        await page.goto(p.path);
        await snap(page, `${device}-${mode.name}-${p.name}`);
      }
      // Administration (réauthentification une fois par contexte).
      await page.goto('/superadmin');
      const sheet = page.getByTestId('reauth-sheet');
      if (await sheet.isVisible({ timeout: 3000 }).catch(() => false)) await confirmIdentity(page, account, { key: KEY });
      await snap(page, `${device}-${mode.name}-superadmin`);
      await page.getByTestId('sa-tab-users').click();
      await snap(page, `${device}-${mode.name}-superadmin-comptes`);
      await page.getByTestId('sa-tab-settings').click();
      await snap(page, `${device}-${mode.name}-superadmin-reglages`);
      await page.goto('/admin');
      if (await sheet.isVisible({ timeout: 3000 }).catch(() => false)) await confirmIdentity(page, account, { key: KEY });
      await snap(page, `${device}-${mode.name}-admin`);
      await ctx.close();
    }
  }
});
