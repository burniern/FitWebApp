import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { devices, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { AppLocale, MeResponse, UserPreferences, WorkoutSet } from '../../../shared/types';
import {
  apiLogin,
  baseUrl,
  cli,
  completeOnboardingApi,
  createAccountViaApi,
  CSRF_HEADERS,
  daysAgoISO,
  loadAccount,
  localISO,
  saveAccount,
  serverState,
  withServerDb,
  type TestAccount,
} from '../helpers';

/**
 * Phase 16 — qualité visible : outils communs à la matrice E2E, à axe-core et aux tests d'accessibilité.
 *
 * - `Combo` : largeur × langue × thème × grand confort ;
 * - `prepareQualityAccounts` : comptes préparés UNE fois (utilisateur avec données, super admin) ;
 * - `openCombo` : contexte navigateur à la bonne largeur, préférences du compte appliquées par l'API ;
 * - `auditPage` : défilement horizontal, textes tronqués / débordants, cibles tactiles, `<html lang>`,
 *   clés i18n brutes ; les erreurs de console sont relevées par `watchConsole`.
 */

export const WIDTHS = [390, 820, 1180, 1440] as const;
export const LOCALES: readonly AppLocale[] = ['fr', 'de', 'it', 'en'];
export type Width = (typeof WIDTHS)[number];
export type Theme = 'light' | 'dark';

export interface Combo {
  width: Width;
  locale: AppLocale;
  theme: Theme;
  comfort: boolean;
}

export const comboName = (c: Combo): string => `${c.width}px ${c.locale} ${c.theme === 'light' ? 'clair' : 'sombre'}${c.comfort ? ' confort' : ''}`;
export const comboSlug = (c: Combo): string => `${c.width}-${c.locale}-${c.theme}${c.comfort ? '-confort' : ''}`;

/** Matrice complète (E2E_MATRIX=full) ou sous-ensemble représentatif (CI de chaque push). */
export const FULL_MATRIX = process.env.E2E_MATRIX === 'full';

export function allCombos(): Combo[] {
  const out: Combo[] = [];
  for (const width of WIDTHS)
    for (const locale of LOCALES)
      for (const theme of ['light', 'dark'] as const) {
        out.push({ width, locale, theme, comfort: false });
        // Grand confort : au moins sur 390 px (iPhone), toutes langues et thèmes.
        if (width === 390) out.push({ width, locale, theme, comfort: true });
      }
  return out;
}

/** Sous-ensemble : chaque largeur, chaque langue, chaque thème et le confort apparaissent au moins une fois. */
export const SMOKE_COMBOS: Combo[] = [
  { width: 390, locale: 'fr', theme: 'light', comfort: false },
  { width: 390, locale: 'de', theme: 'dark', comfort: false },
  { width: 390, locale: 'fr', theme: 'dark', comfort: true },
  { width: 390, locale: 'it', theme: 'light', comfort: true },
  { width: 820, locale: 'it', theme: 'dark', comfort: false },
  { width: 1180, locale: 'en', theme: 'light', comfort: false },
  { width: 1440, locale: 'de', theme: 'light', comfort: false },
];

export const combos = (): Combo[] => (FULL_MATRIX ? allCombos() : SMOKE_COMBOS);

// ───────────── Comptes préparés ─────────────

export const USER_KEY = 'qualite-user';
export const SUPER_KEY = 'qualite-super';

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const tsx = resolve(e2eDir, '../server/node_modules/.bin/tsx');

async function withApi<T>(account: TestAccount, key: string, fn: (api: APIRequestContext) => Promise<T>): Promise<T> {
  const { request } = await import('@playwright/test');
  const api = await request.newContext({ baseURL: baseUrl(), extraHTTPHeaders: CSRF_HEADERS });
  try {
    await apiLogin(api, account, key);
    const state = await api.storageState();
    const cookie = state.cookies.find((c) => c.name === 'fw_session')?.value ?? null;
    saveAccount(key, { ...account, lastStep: loadAccount(key)?.lastStep ?? account.lastStep }, cookie);
    return await fn(api);
  } finally {
    await api.dispose();
  }
}

async function post(api: APIRequestContext, url: string, data: unknown, method: 'post' | 'put' = 'post'): Promise<void> {
  const res = await api[method](url, { headers: CSRF_HEADERS, data });
  expect(res.status(), `${url} : ${await res.text()}`).toBeLessThan(300);
}

/**
 * Comptes de la phase 16, créés une seule fois par serveur (idempotent : le worker peut redémarrer) :
 * - « qualite-user » : profil configuré, repas du jour, pesées, séance en cours, bibliothèque de batch cooking ;
 * - « qualite-super » : super admin (promu par la CLI).
 */
export async function prepareQualityAccounts(): Promise<void> {
  if (!loadAccount(USER_KEY)) {
    const user = await createAccountViaApi({ prefix: 'qualite', displayName: 'Marie-Thérèse Testeuse' });
    saveAccount(USER_KEY, user, null);
    await withApi(user, USER_KEY, async (api) => {
      await completeOnboardingApi(api);
      const today = localISO(new Date());
      const entries: Array<[string, string, number, number]> = [
        ['breakfast', 'Flocons d’avoine complets au lait demi-écrémé', 80, 370],
        ['breakfast', 'Banane', 120, 89],
        ['lunch', 'Émincé de poulet à la zurichoise et röstis', 350, 165],
        ['snack', 'Yogourt nature', 180, 62],
      ];
      for (const [meal, name, quantity_g, kcal] of entries) {
        await post(api, '/api/diary/entries', {
          date: today,
          meal,
          quantity_g,
          name,
          per100: { kcal, protein_g: 6, carbs_g: 14, fat_g: 3 },
          origin: 'manual',
        });
      }
      for (const [days, kg] of [[21, 81.4], [14, 80.9], [7, 80.3], [0, 79.8]] as const) {
        await post(api, '/api/weights', { date: daysAgoISO(days), weight_kg: kg });
      }
      // Séance terminée (historique, Progrès) puis séance en cours (écran séance, mode salle).
      const exercises = (await (await api.get('/api/exercises?q=squat')).json()) as Array<{ id: string; name: string }>;
      const squat = exercises[0];
      expect(squat, 'exercice « squat » introuvable').toBeTruthy();
      const set = (i: number, done: boolean, at: Date): WorkoutSet => ({
        id: crypto.randomUUID(),
        exercise_id: squat!.id,
        exercise_order: 0,
        set_index: i,
        reps: 8,
        weight_kg: 60,
        rest_s: 120,
        done,
        is_warmup: false,
        completed_at: done ? at.toISOString() : null,
      });
      const doneId = crypto.randomUUID();
      const start = new Date(Date.now() - 2 * 86_400_000);
      await post(
        api,
        `/api/workouts/${doneId}`,
        {
          id: doneId,
          name: 'Jambes',
          status: 'active',
          started_at: start.toISOString(),
          ended_at: null,
          template_id: null,
          program_id: null,
          program_day_index: null,
          notes: null,
          sets: [set(0, true, start), set(1, true, start)],
        },
        'put',
      );
      await post(api, `/api/workouts/${doneId}/finish`, {});
      const activeId = crypto.randomUUID();
      await post(
        api,
        `/api/workouts/${activeId}`,
        {
          id: activeId,
          name: 'Séance du jour',
          status: 'active',
          started_at: new Date(Date.now() - 600_000).toISOString(),
          ended_at: null,
          template_id: null,
          program_id: null,
          program_day_index: null,
          notes: null,
          sets: [set(0, true, new Date()), set(1, false, new Date()), set(2, false, new Date())],
        },
        'put',
      );
    });
    // Bibliothèque de batch cooking (pages de recettes réelles enregistrées, sans réseau).
    execFileSync(tsx, [join(e2eDir, 'scripts/seed-batch-library.ts'), join(serverState().dataDir, 'fitwebapp.db'), user.username], {
      cwd: resolve(e2eDir, '../server'),
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
      encoding: 'utf8',
    });
  }
  if (!loadAccount(SUPER_KEY)) {
    const sa = await createAccountViaApi({ role: 'admin', prefix: 'qsuper', displayName: 'Super Admin' });
    expect(cli(['promote', '--role', 'superadmin', sa.username])).toContain('superadmin');
    saveAccount(SUPER_KEY, sa, null);
    await withApi(sa, SUPER_KEY, async (api) => completeOnboardingApi(api));
  }
}

/** Session valide (cookie mémorisé, sinon connexion API mot de passe + TOTP) déposée dans le contexte. */
export async function signIn(context: BrowserContext, key: string): Promise<void> {
  const account = loadAccount(key);
  if (!account) throw new Error(`Compte ${key} non préparé.`);
  if (account.session) {
    await context.addCookies([{ name: 'fw_session', value: account.session, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
    if ((await context.request.get('/api/auth/me')).status() === 200) return;
    await context.clearCookies();
  }
  await apiLogin(context.request, account, key);
  const cookie = (await context.cookies(baseUrl())).find((c) => c.name === 'fw_session')?.value ?? null;
  saveAccount(key, { ...account, lastStep: loadAccount(key)?.lastStep ?? account.lastStep }, cookie);
}

/** Simule une réauthentification récente (mode sensible exigé par le super admin), sans consommer de pas TOTP. */
export function freshReauth(username: string): void {
  withServerDb((db) =>
    db
      .prepare('UPDATE auth_sessions SET reauth_at = ? WHERE user_id = (SELECT id FROM users WHERE username = ?)')
      .run(new Date().toISOString(), username),
  );
}

export async function setPreferences(request: APIRequestContext, patch: Partial<UserPreferences>): Promise<void> {
  const res = await request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: patch });
  expect(res.status(), await res.text()).toBe(200);
}

const LOCALE_TAG: Record<AppLocale, string> = { fr: 'fr-CH', de: 'de-CH', it: 'it-CH', en: 'en-GB' };

/** Appareil émulé pour une largeur : iPhone 14 (390), iPad (820, 1180), bureau (1440). */
export function deviceFor(width: Width): Parameters<Browser['newContext']>[0] {
  if (width === 390) return { ...devices['iPhone 14'] };
  if (width === 820) return { ...devices['iPad (gen 7)'], viewport: { width: 820, height: 1180 } };
  if (width === 1180) return { ...devices['iPad (gen 7) landscape'], viewport: { width: 1180, height: 820 } };
  return { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
}

/**
 * Contexte pour une combinaison : largeur, langue du navigateur, thème système, et préférences locales
 * (écrans publics : connexion, inscription). Service worker bloqué : chaque contexte est neuf, l'installation
 * hors ligne (et son toast) est couverte par les specs fonctionnelles.
 */
export async function newComboContext(browser: Browser, c: Combo, extra: Parameters<Browser['newContext']>[0] = {}): Promise<BrowserContext> {
  const context = await browser.newContext({
    ...deviceFor(c.width),
    baseURL: baseUrl(),
    locale: LOCALE_TAG[c.locale],
    timezoneId: 'Europe/Zurich',
    colorScheme: c.theme,
    serviceWorkers: 'block',
    ...extra,
  });
  const prefs = { locale: c.locale, region: c.locale === 'en' ? 'GB' : 'CH', theme: c.theme, comfort: c.comfort };
  await context.addInitScript((p) => {
    try {
      const key = 'fitwebapp.preferences';
      const cur = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>;
      localStorage.setItem(key, JSON.stringify({ ...cur, ...p }));
    } catch {
      /* stockage indisponible */
    }
  }, prefs);
  return context;
}

/** Applique la combinaison aux préférences du compte connecté (le serveur fait foi une fois connecté). */
export async function applyComboToAccount(context: BrowserContext, c: Combo): Promise<void> {
  await setPreferences(context.request, {
    locale: c.locale,
    region: c.locale === 'en' ? 'GB' : 'CH',
    theme: c.theme,
    comfort: c.comfort,
    unit_system: 'metric',
    energy_unit: 'kcal',
  });
}

export async function me(request: APIRequestContext): Promise<MeResponse> {
  return (await (await request.get('/api/auth/me')).json()) as MeResponse;
}

// ───────────── Console ─────────────

/**
 * Erreurs de console tolérées (justifiées) :
 * - 401 sur /api/auth/me : écrans publics (connexion, inscription), le client teste la session ;
 * - images externes (photos de recettes du batch cooking, hôtes d'origine) : réseau coupé pendant les E2E.
 */
const CONSOLE_ALLOW: RegExp[] = [/Failed to load resource: the server responded with a status of 401/];

export interface ConsoleWatch {
  errors: string[];
  reset(): void;
}

export function watchConsole(page: Page): ConsoleWatch {
  const w: ConsoleWatch = {
    errors: [],
    reset() {
      w.errors.length = 0;
    },
  };
  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    const text = `${msg.text()} ${msg.location().url ?? ''}`.trim();
    if (CONSOLE_ALLOW.some((re) => re.test(text))) return;
    w.errors.push(text);
  });
  page.on('pageerror', (err) => w.errors.push(`pageerror: ${err.message}`));
  return w;
}

// ───────────── Attente d'un écran ─────────────

/** Écran prêt : réseau calme, titre visible, langue appliquée, plus d'indicateur de chargement, animations finies. */
export async function settle(page: Page, locale: AppLocale | null): Promise<void> {
  await page.waitForLoadState('networkidle');
  if (locale) await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0, { timeout: 10_000 });
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(250);
}

// ───────────── Vérifications d'un écran ─────────────

/**
 * Exceptions JUSTIFIÉES pour les textes tronqués (sélecteurs CSS testés avec `closest`) :
 * - `[data-truncate-ok]` : contenus saisis par l'utilisateur ou venant de sources externes (nom d'aliment,
 *   de recette, d'exercice, nom d'utilisateur) volontairement abrégés par une ellipse dans une liste, le texte
 *   complet restant accessible (détail au toucher, attribut `title` ou nom accessible) ;
 * - `.sr-only` : texte réservé aux lecteurs d'écran (boîte de 1 px par construction).
 */
export const TRUNCATION_EXCEPTIONS = ['[data-truncate-ok]', '.sr-only'];

/**
 * Exceptions JUSTIFIÉES pour la taille des cibles :
 * - liens dans un texte courant (WCAG 2.5.8, exception « inline ») ;
 * - `[data-target-ok]` : cible plus petite dont la zone tactile est agrandie autrement (marge cliquable du parent).
 */
export const TARGET_EXCEPTIONS = ['[data-target-ok]'];

export interface PageIssues {
  horizontalScroll: string | null;
  truncated: string[];
  smallTargets: string[];
  lang: string | null;
  rawKeys: string[];
}

export async function auditPage(page: Page, opts: { locale: AppLocale; minTarget: number }): Promise<PageIssues> {
  return page.evaluate(
    ({ locale, minTarget, truncExc, targetExc }) => {
      const describe = (el: Element): string => {
        const tid = el.getAttribute('data-testid');
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
        const label = el.getAttribute('aria-label');
        return `<${el.tagName.toLowerCase()}${tid ? ` data-testid="${tid}"` : ''}${label ? ` aria-label="${label}"` : ''}> « ${text} »`;
      };
      const visible = (el: Element): boolean => {
        const h = el as HTMLElement;
        if (typeof h.checkVisibility === 'function' && !h.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
        if (el.closest('[aria-hidden="true"], [inert]')) return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      };

      // 1. Défilement horizontal de la page.
      const docW = document.documentElement.scrollWidth;
      const horizontalScroll = docW > window.innerWidth + 1 ? `scrollWidth ${docW} > largeur ${window.innerWidth}` : null;

      // 2. Textes tronqués ou débordants.
      const truncated: string[] = [];
      const skipTags = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'SCRIPT', 'STYLE', 'svg', 'NOSCRIPT', 'TITLE']);
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>('*'))) {
        if (skipTags.has(el.tagName)) continue;
        const ownText = Array.from(el.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '');
        if (!ownText) continue;
        if (truncExc.some((s) => el.closest(s))) continue;
        if (!visible(el)) continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'inline' || cs.display === 'contents') continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 2) continue;
        if (el.scrollWidth > el.clientWidth + 1) {
          truncated.push(`${describe(el)} : largeur du texte ${el.scrollWidth} > boîte ${el.clientWidth}`);
          continue;
        }
        if ((cs.webkitLineClamp && cs.webkitLineClamp !== 'none') || cs.overflowY === 'hidden') {
          if (el.scrollHeight > el.clientHeight + 2 && cs.overflowY !== 'visible') {
            truncated.push(`${describe(el)} : hauteur du texte ${el.scrollHeight} > boîte ${el.clientHeight}`);
            continue;
          }
        }
        // Texte qui sort de l'écran (sauf à l'intérieur d'un conteneur à défilement horizontal voulu).
        if (r.right > window.innerWidth + 1 || r.left < -1) {
          let scroller: HTMLElement | null = el.parentElement;
          let inScroller = false;
          while (scroller && scroller !== document.body) {
            const o = getComputedStyle(scroller).overflowX;
            if (o === 'auto' || o === 'scroll') {
              inScroller = true;
              break;
            }
            scroller = scroller.parentElement;
          }
          if (!inScroller) truncated.push(`${describe(el)} : hors de l'écran (${Math.round(r.left)} → ${Math.round(r.right)})`);
        }
      }

      // 3. Cibles tactiles.
      const smallTargets: string[] = [];
      const interactive =
        'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="switch"], [role="tab"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"], [tabindex]:not([tabindex="-1"])';
      const seen = new Set<Element>();
      for (const el of Array.from(document.body.querySelectorAll<HTMLElement>(interactive))) {
        if (targetExc.some((s) => el.closest(s))) continue;
        let target: HTMLElement = el;
        const r0 = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        // Case à cocher / bouton radio / interrupteur masqué visuellement : la cible est son libellé.
        const hidden = r0.width <= 2 || r0.height <= 2 || cs.opacity === '0' || cs.clipPath.includes('inset(50%)') || cs.clip.startsWith('rect(0');
        const isToggle = el.tagName === 'INPUT' && ['checkbox', 'radio'].includes((el as HTMLInputElement).type);
        if (isToggle && !hidden && el.parentElement?.tagName === 'LABEL') {
          // Case dans un libellé qui l'englobe (zone tactile agrandie) : la cible est le libellé.
          target = el.parentElement;
        } else if (hidden) {
          const label = el.closest('label') ?? (el.id ? document.querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`) : null);
          if (!label) {
            if (r0.width <= 2 && r0.height <= 2) continue; // lien d'évitement ou élément technique masqué
            target = el;
          } else target = label as HTMLElement;
        }
        if (seen.has(target)) continue;
        seen.add(target);
        if (!visible(target)) continue;
        // Exception WCAG 2.5.8 « inline » : lien au fil d'une phrase.
        if (target.tagName === 'A' && getComputedStyle(target).display === 'inline') {
          const parent = target.parentElement;
          const siblingsText = parent
            ? Array.from(parent.childNodes).some((n) => n !== target && n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')
            : false;
          if (siblingsText) continue;
        }
        const r = target.getBoundingClientRect();
        if (r.width + 0.5 < minTarget || r.height + 0.5 < minTarget)
          smallTargets.push(`${describe(target)} : ${Math.round(r.width)} × ${Math.round(r.height)} px`);
      }

      // 4. Langue du document.
      const htmlLang = document.documentElement.lang;
      const lang = htmlLang === locale ? null : `<html lang="${htmlLang}"> au lieu de « ${locale} »`;

      // 5. Clés i18n brutes (texte visible + libellés accessibles, textes indicatifs, titres).
      const rawKeys: string[] = [];
      const texts: string[] = [document.body.innerText];
      for (const el of Array.from(document.body.querySelectorAll('[aria-label], [placeholder], [title], [alt]'))) {
        for (const a of ['aria-label', 'placeholder', 'title', 'alt']) {
          const v = el.getAttribute(a);
          if (v) texts.push(v);
        }
      }
      const nsKey = /\b[a-z][a-zA-Z]+:[a-z][a-zA-Z0-9_]*(?:\.[a-zA-Z0-9_]+)+\b/g;
      const dotted = /(?<![\w@/.:-])[a-z][a-zA-Z0-9_]*\.[a-z][a-zA-Z0-9_]*\.[a-z][a-zA-Z0-9_]*(?![\w@/-]|\.[a-z])/g;
      for (const t of texts) {
        for (const m of t.matchAll(nsKey)) if (!/^(https?|mailto|tel):/.test(m[0])) rawKeys.push(m[0]);
        for (const m of t.matchAll(dotted)) {
          // Noms de domaine (« www.exemple.ch », « fitwebapp.example.com ») : pas des clés.
          if (/\.(ch|com|org|net|fr|de|it|uk|io|app|dev|local|example)$/.test(m[0]) || m[0].startsWith('www.')) continue;
          rawKeys.push(m[0]);
        }
      }

      return { horizontalScroll, truncated, smallTargets, lang, rawKeys: Array.from(new Set(rawKeys)) };
    },
    { locale: opts.locale, minTarget: opts.minTarget, truncExc: TRUNCATION_EXCEPTIONS, targetExc: TARGET_EXCEPTIONS },
  );
}

export function formatIssues(screen: string, i: PageIssues, consoleErrors: string[]): string[] {
  const out: string[] = [];
  if (i.horizontalScroll) out.push(`[${screen}] défilement horizontal : ${i.horizontalScroll}`);
  for (const t of i.truncated) out.push(`[${screen}] texte tronqué/débordant : ${t}`);
  for (const t of i.smallTargets) out.push(`[${screen}] cible trop petite : ${t}`);
  if (i.lang) out.push(`[${screen}] langue : ${i.lang}`);
  for (const k of i.rawKeys) out.push(`[${screen}] clé i18n brute : ${k}`);
  for (const e of consoleErrors) out.push(`[${screen}] console : ${e}`);
  return out;
}

// ───────────── axe-core ─────────────

export const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * Exceptions axe (justifiées, documentées) :
 * - `AXE_EXCLUDE` : éléments exclus de l'analyse — aucun ;
 * - cibles recouvertes par un élément COLLANT ou FIXE (barre « Ajouter un repas » de l'écran Aujourd'hui, barre de
 *   navigation basse, en-têtes collants) : le contenu défile sous ces barres, et selon la position de défilement
 *   axe (règle `target-size`) signale une cible momentanément recouverte. Ce n'est pas une cible trop petite : il
 *   suffit de défiler, et `scroll-padding-bottom` (styles.css) évite qu'un élément focalisé reste masqué
 *   (WCAG 2.4.11). Seuls les nœuds `target-size` recouverts UNIQUEMENT par de tels éléments sont écartés.
 */
export const AXE_EXCLUDE: string[] = [];

export interface AxeFinding {
  rule: string;
  impact: string;
  help: string;
  targets: string[];
}

type AxeNode = Awaited<ReturnType<AxeBuilder['analyze']>>['violations'][number]['nodes'][number];
/** Sélecteurs des nœuds liés (pour `target-size` : éléments qui recouvrent la cible). */
const relatedOf = (n: AxeNode): string[] =>
  [...n.any, ...n.all, ...n.none].flatMap((c) => c.relatedNodes ?? []).map((r) => r.target.join(' '));

export async function runAxe(page: Page): Promise<AxeFinding[]> {
  let builder = new AxeBuilder({ page }).withTags(WCAG_TAGS);
  for (const sel of AXE_EXCLUDE) builder = builder.exclude(sel);
  const res = await builder.analyze();
  const out: AxeFinding[] = [];
  for (const v of res.violations) {
    const nodes: AxeNode[] = [];
    for (const n of v.nodes) {
      const related = relatedOf(n);
      if (v.id === 'target-size' && related.length > 0) {
        const allPinned = await page.evaluate(
          (sels) =>
            sels.every((sel) => {
              const el = document.querySelector(sel);
              const pos = el ? getComputedStyle(el).position : '';
              return pos === 'sticky' || pos === 'fixed';
            }),
          related,
        );
        if (allPinned) continue;
      }
      nodes.push(n);
    }
    if (nodes.length === 0) continue;
    out.push({
      rule: v.id,
      impact: v.impact ?? 'inconnu',
      help: v.help,
      targets: nodes
        .slice(0, 6)
        .map(
          (n) =>
            `${n.target.join(' ')} ${n.html.replace(/\s+/g, ' ').slice(0, 160)}${n.failureSummary ? ` — ${n.failureSummary.split('\n').slice(1, 2).join('')}` : ''}${relatedOf(n).length ? ` (recouvert par : ${relatedOf(n).join(', ')})` : ''}`,
        ),
    });
  }
  return out;
}

export const isSerious = (f: AxeFinding): boolean => f.impact === 'serious' || f.impact === 'critical';
