import { expect, test, type BrowserContext } from '@playwright/test';
import {
  applyComboToAccount,
  comboName,
  FULL_MATRIX,
  isSerious,
  newComboContext,
  prepareQualityAccounts,
  runAxe,
  settle,
  signIn,
  WCAG_TAGS,
  type Combo,
} from './quality';
import { SCREENS } from './screens';

/**
 * Phase 16 — axe-core (@axe-core/playwright) sur les écrans clés, règles WCAG 2.2 AA
 * (wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa), en clair, en sombre et en grand confort.
 * Attendu : 0 violation « serious » ou « critical ». Les violations « moderate » / « minor » sont relevées
 * en annotation du test (sans bloquer).
 *
 * Mode salle : à 820 px (tablette), où il est proposé. Matrice complète (E2E_MATRIX=full) : aussi les autres
 * langues (390 px clair) et le bureau (1440 px clair et sombre).
 */

const AXE_COMBOS: Combo[] = [
  { width: 390, locale: 'fr', theme: 'light', comfort: false },
  { width: 390, locale: 'fr', theme: 'dark', comfort: false },
  { width: 390, locale: 'fr', theme: 'light', comfort: true },
  { width: 820, locale: 'fr', theme: 'dark', comfort: false },
  ...(FULL_MATRIX
    ? ([
        { width: 390, locale: 'fr', theme: 'dark', comfort: true },
        { width: 390, locale: 'de', theme: 'light', comfort: false },
        { width: 390, locale: 'it', theme: 'light', comfort: false },
        { width: 390, locale: 'en', theme: 'light', comfort: false },
        { width: 1440, locale: 'fr', theme: 'light', comfort: false },
        { width: 1440, locale: 'fr', theme: 'dark', comfort: false },
      ] satisfies Combo[])
    : []),
];

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await prepareQualityAccounts();
});

for (const combo of AXE_COMBOS) {
  test(`axe ${WCAG_TAGS.join('+')} — ${comboName(combo)}`, async ({ browser }) => {
    test.setTimeout(240_000);
    const serious: string[] = [];
    const minor: string[] = [];
    const contexts = new Map<string, BrowserContext>();
    // 820 px : le mode salle remplace la séance ; ailleurs, la séance normale.
    const screens = SCREENS.filter((s) => (s.only ? s.only(combo) : true));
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
        try {
          await screen.open(page);
          await settle(page, combo.locale);
          for (const f of await runAxe(page)) {
            const line = `[${screen.id}] ${f.rule} (${f.impact}) — ${f.help}\n      ${f.targets.join('\n      ')}`;
            (isSerious(f) ? serious : minor).push(line);
          }
        } catch (e) {
          serious.push(`[${screen.id}] écran non chargé : ${(e as Error).message.split('\n')[0]}`);
        } finally {
          await page.close();
        }
      }
    } finally {
      for (const c of contexts.values()) await c.close();
    }
    for (const m of minor) test.info().annotations.push({ type: 'axe (moderate/minor)', description: m });
    if (minor.length > 0) console.log(`axe ${comboName(combo)} — violations modérées ou mineures (non bloquantes) :\n${minor.join('\n')}`);
    expect(serious, `Violations axe sérieuses ou critiques en ${comboName(combo)} :\n${serious.join('\n')}`).toEqual([]);
  });
}
