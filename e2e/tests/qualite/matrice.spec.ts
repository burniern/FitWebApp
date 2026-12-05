import { expect, test, type BrowserContext } from '@playwright/test';
import { join } from 'node:path';
import { SCREENSHOTS_DIR } from '../helpers';
import {
  applyComboToAccount,
  auditPage,
  comboName,
  comboSlug,
  combos,
  formatIssues,
  FULL_MATRIX,
  newComboContext,
  prepareQualityAccounts,
  settle,
  signIn,
  watchConsole,
} from './quality';
import { screensFor } from './screens';

/**
 * Phase 16 — matrice E2E : largeurs 390 / 820 / 1180 / 1440 px × fr / de / it / en × clair / sombre
 * (+ grand confort à 390 px). Sur chaque écran : pas de défilement horizontal, aucun texte tronqué ou débordant,
 * cibles ≥ 48 px (≥ 56 px en confort), `<html lang>` correct, aucune clé i18n brute, aucune erreur de console.
 *
 * Projection : sous-ensemble représentatif par défaut (CI de chaque push), matrice complète avec E2E_MATRIX=full
 * (workflow_dispatch, nuit). Un seul serveur, comptes préparés une fois (voir quality.ts).
 */
test.beforeAll(async () => {
  test.setTimeout(120_000);
  await prepareQualityAccounts();
});

for (const combo of combos()) {
  test(`matrice ${comboName(combo)}`, async ({ browser }) => {
    test.setTimeout(FULL_MATRIX ? 240_000 : 180_000);
    const minTarget = combo.comfort ? 56 : 48;
    const screens = screensFor(combo);
    const problems: string[] = [];
    const contexts = new Map<string, BrowserContext>();
    try {
      for (const screen of screens) {
        const key = screen.account ?? 'public';
        let context = contexts.get(key);
        if (!context) {
          context = await newComboContext(browser, combo);
          if (screen.account) {
            await signIn(context, screen.account);
            await applyComboToAccount(context, combo);
          }
          contexts.set(key, context);
        }
        const page = await context.newPage();
        const consoleWatch = watchConsole(page);
        try {
          await screen.open(page);
          await settle(page, combo.locale);
          const issues = await auditPage(page, { locale: combo.locale, minTarget });
          const found = formatIssues(screen.id, issues, consoleWatch.errors);
          problems.push(...found);
          if (SCREENSHOTS_DIR && found.length > 0) {
            await page.screenshot({ path: join(SCREENSHOTS_DIR, `matrice-${comboSlug(combo)}-${screen.id}.png`), fullPage: true });
          }
        } catch (e) {
          problems.push(`[${screen.id}] écran non chargé : ${(e as Error).message.split('\n')[0]}`);
          if (SCREENSHOTS_DIR) await page.screenshot({ path: join(SCREENSHOTS_DIR, `matrice-${comboSlug(combo)}-${screen.id}-erreur.png`) }).catch(() => {});
        } finally {
          await page.close();
        }
      }
    } finally {
      for (const c of contexts.values()) await c.close();
    }
    expect(problems, `${problems.length} problème(s) en ${comboName(combo)} :\n${problems.join('\n')}`).toEqual([]);
  });
}
