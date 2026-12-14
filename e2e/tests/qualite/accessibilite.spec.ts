import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { completeOnboardingApi, mainAccount, SCREENSHOTS_DIR } from '../helpers';
import {
  applyComboToAccount,
  newComboContext,
  prepareQualityAccounts,
  settle,
  signIn,
  USER_KEY,
  type Combo,
} from './quality';
import { SCREENS } from './screens';

/**
 * Phase 16 — tests d'accessibilité spécifiques, en complément de la matrice et d'axe-core :
 * - taille de texte du système à 200 % (police par défaut du navigateur 16 → 32 px) : pas de défilement
 *   horizontal, aucun chevauchement de textes ou de commandes, défilement vertical possible ;
 * - `prefers-reduced-motion: reduce` : animations et transitions coupées ;
 * - navigation complète au clavier : ajout d'un aliment, puis enregistrement d'une série ;
 * - focus visible sur chaque élément atteint au clavier, sur les écrans clés.
 */

const IPHONE_FR: Combo = { width: 390, locale: 'fr', theme: 'light', comfort: false };
const KEYBOARD_KEY = 'qualite-clavier';

test.beforeAll(async () => {
  test.setTimeout(120_000);
  await prepareQualityAccounts();
});

// ───────────── Taille de texte 200 % ─────────────

/** Chevauchements entre éléments de texte ou commandes (hors éléments collants/fixes sous lesquels le contenu défile). */
async function overlaps(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const pinned = (el: Element): boolean => {
      for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
        const p = getComputedStyle(e).position;
        if (p === 'fixed' || p === 'sticky') return true;
      }
      return false;
    };
    const leaves: Array<{ el: Element; r: DOMRect }> = [];
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      if (['SCRIPT', 'STYLE', 'svg', 'path', 'OPTION'].includes(el.tagName)) continue;
      const own = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
      const control = el.matches('input:not([type=hidden]), select, textarea');
      if (!own && !control) continue;
      if (el.closest('.sr-only, [aria-hidden="true"]') || pinned(el)) continue;
      const h = el as HTMLElement;
      if (typeof h.checkVisibility === 'function' && !h.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      // Boîte du TEXTE (et non de l'élément) : un bloc peut être large sans que son texte touche le voisin.
      let r: DOMRect;
      if (control) r = el.getBoundingClientRect();
      else {
        const range = document.createRange();
        range.selectNodeContents(el);
        r = range.getBoundingClientRect();
      }
      if (r.width < 2 || r.height < 2) continue;
      leaves.push({ el, r });
    }
    const out: string[] = [];
    // Colonne écrasée : un mot de 6 lettres ou plus coupé dans une boîte de moins de 3 caractères de large
    // (« P / e / t / i / t »…), illisible même sans chevauchement.
    for (const { el, r } of leaves) {
      if (el.matches('input, select, textarea')) continue;
      const fs = parseFloat(getComputedStyle(el).fontSize);
      const longWord = (el.textContent ?? '').split(/\s+/).some((w) => w.length >= 6);
      // La boîte qui contient le texte doit elle aussi être étroite : un libellé de deux mots courts qui passe
      // normalement à la ligne dans une rangée large (« Saisie / vocale ») n'est pas une colonne écrasée.
      const box = (el.parentElement ?? el).getBoundingClientRect();
      if (longWord && r.width < 3 * fs && r.height > 2.5 * fs && box.width < 3 * fs) out.push(`<${el.tagName.toLowerCase()}> « ${(el.textContent ?? '').trim().slice(0, 30)} » écrasé (${Math.round(r.width)} px de large)`);
    }
    for (let i = 0; i < leaves.length; i++) {
      for (let j = i + 1; j < leaves.length; j++) {
        const a = leaves[i]!;
        const b = leaves[j]!;
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const hgt = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        // Tolérance de 4 px (interlignage, jambages).
        if (w > 4 && hgt > 4) {
          const d = (e: Element) => `<${e.tagName.toLowerCase()}> « ${(e.textContent ?? (e as HTMLInputElement).value ?? '').trim().slice(0, 30)} »`;
          out.push(`${d(a.el)} chevauche ${d(b.el)}`);
        }
      }
    }
    return out.slice(0, 20);
  });
}

test('taille de texte du système à 200 % : pas de défilement horizontal, pas de chevauchement, défilement possible', async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await newComboContext(browser, IPHONE_FR);
  const anon = await newComboContext(browser, IPHONE_FR);
  await signIn(context, USER_KEY);
  await applyComboToAccount(context, IPHONE_FR);
  const problems: string[] = [];
  const screens = SCREENS.filter((s) => ['aujourdhui', 'journal', 'ajout-aliment', 'seance', 'profil', 'preferences', 'connexion'].includes(s.id));
  try {
    for (const screen of screens) {
      const page = await (screen.account ? context : anon).newPage();
      // Police par défaut du navigateur 16 → 32 px : équivalent de la taille de texte du système à 200 %.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Page.enable');
      await cdp.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
      try {
        await screen.open(page);
        await settle(page, 'fr');
        const rootPx = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
        expect(rootPx, 'la taille de police racine suit le réglage du navigateur').toBeGreaterThanOrEqual(32);
        const scroll = await page.evaluate(() => ({
          sw: document.documentElement.scrollWidth,
          w: window.innerWidth,
          sh: document.documentElement.scrollHeight,
          h: window.innerHeight,
          overflowY: getComputedStyle(document.body).overflowY,
        }));
        if (scroll.sw > scroll.w + 1) problems.push(`[${screen.id}] défilement horizontal (${scroll.sw} > ${scroll.w})`);
        if (scroll.sh > scroll.h && scroll.overflowY === 'hidden') problems.push(`[${screen.id}] contenu plus haut que l'écran mais défilement bloqué`);
        // Le bas du contenu reste atteignable : on défile jusqu'en bas.
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(150);
        const atBottom = await page.evaluate(() => Math.abs(window.scrollY + window.innerHeight - document.documentElement.scrollHeight) <= 2);
        if (scroll.sh > scroll.h && !atBottom) problems.push(`[${screen.id}] impossible de défiler jusqu'en bas`);
        await page.evaluate(() => window.scrollTo(0, 0));
        for (const o of await overlaps(page)) problems.push(`[${screen.id}] ${o}`);
        if (SCREENSHOTS_DIR) await page.screenshot({ path: join(SCREENSHOTS_DIR, `zoom200-${screen.id}.png`), fullPage: true });
      } finally {
        await page.close();
      }
    }
  } finally {
    await context.close();
    await anon.close();
  }
  expect(problems, problems.join('\n')).toEqual([]);
});

// ───────────── Mouvement réduit ─────────────

async function longestMotion(page: Page): Promise<{ max: number; where: string }> {
  return page.evaluate(() => {
    const secs = (v: string) => Math.max(0, ...v.split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) / 1000 : parseFloat(x)) || 0));
    let max = 0;
    let where = '';
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo);
        const hasAnim = cs.animationName !== 'none';
        const t = Math.max(secs(cs.transitionDuration), hasAnim ? secs(cs.animationDuration) : 0);
        if (t > max) {
          max = t;
          where = `<${el.tagName.toLowerCase()} class="${(el.getAttribute('class') ?? '').slice(0, 80)}">${pseudo ?? ''}`;
        }
      }
    }
    return { max, where };
  });
}

test('prefers-reduced-motion : animations et transitions coupées (écrans et feuille ouverte)', async ({ browser }) => {
  test.setTimeout(120_000);
  for (const reduced of [false, true]) {
    const context = await newComboContext(browser, IPHONE_FR, { reducedMotion: reduced ? 'reduce' : 'no-preference' });
    await signIn(context, USER_KEY);
    await applyComboToAccount(context, IPHONE_FR);
    const page = await context.newPage();
    await page.goto('/');
    await settle(page, 'fr');
    const home = await longestMotion(page);
    // Feuille du bas (ajout d'une pesée) : animation d'ouverture.
    await page.getByTestId('today-weight-add').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const sheet = await longestMotion(page);
    if (reduced) {
      expect(home.max, `transition/animation restante : ${home.where}`).toBeLessThanOrEqual(0.001);
      expect(sheet.max, `transition/animation restante : ${sheet.where}`).toBeLessThanOrEqual(0.001);
    } else {
      // Contrôle : sans la préférence, l'interface a bien des transitions (le test ci-dessus n'est pas vide de sens).
      expect(Math.max(home.max, sheet.max)).toBeGreaterThan(0.05);
    }
    await context.close();
  }
});

// ───────────── Clavier ─────────────

/** Le focus est visible : contour non transparent ou anneau (box-shadow), sur l'élément ou son cadre. */
async function focusIndicator(page: Page): Promise<{ ok: boolean; what: string }> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return { ok: false, what: 'aucun élément focalisé' };
    const what = `<${el.tagName.toLowerCase()}${el.dataset.testid ? ` data-testid="${el.dataset.testid}"` : ''}> « ${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40)} »`;
    const visibleRing = (e: Element) => {
      const cs = getComputedStyle(e);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 1 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.outlineColor);
      const shadow = cs.boxShadow !== 'none' && !/^(rgba\(\d+, \d+, \d+, 0\) 0px 0px 0px 0px,?\s*)+$/.test(cs.boxShadow);
      return outline || shadow;
    };
    if (visibleRing(el)) return { ok: true, what };
    // Champ dans un cadre stylé à `:focus-within` (Input) : on accepte le cadre s'il porte l'anneau.
    const frame = el.parentElement;
    if (frame && frame.matches(':focus-within') && visibleRing(frame)) return { ok: true, what };
    return { ok: false, what };
  });
}

const bodyFocused = (page: Page) => page.evaluate(() => !document.activeElement || document.activeElement === document.body);

/**
 * Appuie sur Tab (ou Maj+Tab si `backward`) jusqu'à atteindre `target` (au plus `max` fois), en vérifiant le focus
 * visible à chaque étape.
 */
async function tabTo(page: Page, target: Locator, problems: string[], max = 80, backward = false): Promise<void> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(backward ? 'Shift+Tab' : 'Tab');
    if (await bodyFocused(page)) continue; // fin du document : le focus repart du début au Tab suivant
    const f = await focusIndicator(page);
    if (!f.ok && f.what !== 'aucun élément focalisé') problems.push(`focus invisible : ${f.what}`);
    if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
  }
  throw new Error(`Élément non atteint au clavier en ${max} tabulations : ${target.toString()}`);
}

test('clavier seul : ajout d’un aliment au journal, puis enregistrement d’une série', async ({ browser }) => {
  test.setTimeout(180_000);
  await mainAccount(KEYBOARD_KEY);
  const context = await newComboContext(browser, { ...IPHONE_FR, width: 1440 });
  await signIn(context, KEYBOARD_KEY);
  await completeOnboardingApi(context.request);
  await applyComboToAccount(context, { ...IPHONE_FR, width: 1440 });
  const page = await context.newPage();
  const problems: string[] = [];

  // 1. Journal → « Ajouter » au petit-déjeuner → recherche → aliment → quantité → valider.
  await page.goto('/journal');
  await settle(page, 'fr');
  await tabTo(page, page.getByTestId('journal-add-breakfast'), problems);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/journal\/ajouter/);
  const search = page.getByTestId('food-search-input');
  await expect(search).toBeFocused(); // champ de recherche focalisé d'emblée
  await page.keyboard.type('pomme crue');
  const apple = page.getByTestId('food-result').filter({ hasText: 'Pomme, crue' }).first();
  await expect(apple).toBeVisible({ timeout: 15_000 });
  await tabTo(page, apple.locator('button').or(apple).first(), problems);
  await page.keyboard.press('Enter');
  const qty = page.getByTestId('qty-input');
  await expect(qty).toBeVisible();
  if (!(await qty.evaluate((el) => el === document.activeElement))) await tabTo(page, qty, problems, 20);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('150');
  await expect(page.getByTestId('qty-preview-kcal')).toHaveText(/78\skcal/);
  await tabTo(page, page.getByTestId('qty-submit'), problems, 20);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.getByTestId('journal-meal-breakfast').getByTestId('journal-entry').filter({ hasText: 'Pomme, crue' })).toContainText('150 g');

  // 2. Entraînement → séance libre → ajout d'un exercice → charge, répétitions → série faite.
  await page.goto('/entrainement');
  await settle(page, 'fr');
  await tabTo(page, page.getByTestId('coach-own-session'), problems);
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByTestId('training-start-empty'), problems);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/entrainement\/seance$/);
  await tabTo(page, page.getByTestId('session-add-exercise'), problems);
  await page.keyboard.press('Enter');
  const pickerSearch = page.getByTestId('picker-search');
  await expect(pickerSearch).toBeVisible();
  if (!(await pickerSearch.evaluate((el) => el === document.activeElement))) await tabTo(page, pickerSearch, problems, 20);
  await page.keyboard.type('squat');
  const result = page.getByTestId('picker-result').first();
  await expect(result).toContainText('Squat');
  await tabTo(page, result, problems, 30);
  await page.keyboard.press('Enter');
  const row = page.getByTestId('session-exercise').first().getByTestId('set-row').first();
  await expect(row).toBeVisible();
  await tabTo(page, row.getByTestId('set-weight'), problems, 60);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('42,5');
  await tabTo(page, row.getByTestId('set-reps'), problems, 10);
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('10');
  // « Série faite » est en haut de la ligne (avant les champs dans l'ordre visuel et DOM) : Maj+Tab.
  await tabTo(page, row.getByTestId('set-done'), problems, 10, true);
  await page.keyboard.press('Space');
  await expect(row).toHaveAttribute('data-done', 'true');
  await expect(row.getByTestId('set-weight')).toHaveValue('42,5');
  await expect(row.getByTestId('set-reps')).toHaveValue('10');
  // Échap ferme le minuteur de repos / les feuilles sans piéger le focus.
  await page.keyboard.press('Escape');

  // Ménage : séance abandonnée (ne fausse pas les relances).
  await page.getByTestId('session-discard').click();
  await page.getByRole('button', { name: 'Abandonner', exact: true }).click();
  await expect(page).toHaveURL(/\/entrainement$/);
  await context.close();
  expect(problems, problems.join('\n')).toEqual([]);
});

// ───────────── Focus visible partout ─────────────

test('focus visible sur chaque élément atteint au clavier (écrans clés, clair et sombre)', async ({ browser }) => {
  test.setTimeout(240_000);
  const problems: string[] = [];
  const ids = ['aujourdhui', 'journal', 'ajout-aliment', 'seance', 'progres', 'profil', 'preferences', 'soutenir', 'connexion', 'inscription', 'batch'];
  for (const theme of ['light', 'dark'] as const) {
    const combo: Combo = { ...IPHONE_FR, theme };
    const context = await newComboContext(browser, combo);
    const anon = await newComboContext(browser, combo);
    await signIn(context, USER_KEY);
    await applyComboToAccount(context, combo);
    try {
      for (const screen of SCREENS.filter((s) => ids.includes(s.id))) {
        const page = await (screen.account ? context : anon).newPage();
        try {
          await screen.open(page);
          await settle(page, 'fr');
          await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
          const seen = new Set<string>();
          for (let i = 0; i < 60; i++) {
            await page.keyboard.press('Tab');
            if (await bodyFocused(page)) break; // dernier élément dépassé
            const key = await page.evaluate(() => {
              const el = document.activeElement;
              return el ? `${el.tagName}#${Array.from(el.parentElement?.children ?? []).indexOf(el)}:${el.outerHTML.slice(0, 120)}` : '';
            });
            if (seen.has(key)) break; // boucle terminée
            seen.add(key);
            const f = await focusIndicator(page);
            if (!f.ok) problems.push(`[${screen.id} ${theme}] focus invisible : ${f.what}`);
          }
        } finally {
          await page.close();
        }
      }
    } finally {
      await context.close();
      await anon.close();
    }
  }
  expect([...new Set(problems)], [...new Set(problems)].join('\n')).toEqual([]);
});
