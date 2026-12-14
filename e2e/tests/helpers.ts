import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type CDPSession,
  type Page,
} from '@playwright/test';
import { devices } from '@playwright/test';
import type { LoginResponse, MeResponse, ProfileInput, PublicConfig, RecoveryCodesResponse, TotpSetupResponse } from '../../shared/types';

/**
 * Helpers E2E (phase 7 : comptes multi-utilisateurs).
 *
 * Le script `scripts/start-server.mjs` écrit l'état de chaque serveur dans `e2e/.run/server-<port>.json`
 * (DATA_DIR, clé de chiffrement, PUBLIC_URL, lien d'invitation d'amorçage). Les comptes de test sont créés :
 * - par le lien d'amorçage (administrateur, dans accounts.spec.ts) ;
 * - sinon par la CLI du serveur (`node server/dist/cli.js invite --role user`) puis l'API d'acceptation, avec
 *   mot de passe + TOTP (code calculé ici, RFC 6238).
 * Les comptes et leur dernier pas TOTP utilisé sont mémorisés dans `e2e/.run/accounts-<port>.json` (le worker
 * Playwright peut redémarrer entre deux fichiers ; l'anti-rejeu TOTP du serveur impose un pas nouveau à chaque code).
 */

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runDir = join(e2eDir, '.run');
const cliEntry = resolve(e2eDir, '../server/dist/cli.js');

/** En-tête anti-CSRF exigé par le serveur sur toute méthode non sûre (le navigateur l'ajoute via le client API). */
export const CSRF_HEADERS = { 'X-FW-Requested-With': 'fitwebapp' } as const;

/** Mot de passe des comptes de test (≥ 12 caractères, hors liste des mots de passe courants). */
export const PASSWORD = 'e2e-Velo-Montagne-42';

// ───────────── Serveur ─────────────

interface ServerState {
  port: number;
  dataDir: string;
  encryptionKey: string;
  publicUrl: string;
  bootstrapUrl: string | null;
  /** Secret du webhook Stripe du serveur E2E (phase 15). */
  stripeWebhookSecret: string;
}

export function baseUrl(): string {
  const url = test.info().project.use.baseURL;
  if (!url) throw new Error('baseURL absent de la configuration Playwright.');
  return url;
}

const portOf = (url: string) => new URL(url).port;

export function serverState(): ServerState {
  const file = join(runDir, `server-${portOf(baseUrl())}.json`);
  if (!existsSync(file)) throw new Error(`État du serveur E2E introuvable (${file}) : lancez les tests via « npm run e2e ».`);
  return JSON.parse(readFileSync(file, 'utf8')) as ServerState;
}

/** Exécute la CLI du serveur (même DATA_DIR / clé que le serveur en cours) et renvoie sa sortie. */
export function cli(args: string[]): string {
  const s = serverState();
  return execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', cliEntry, ...args], {
    cwd: e2eDir,
    env: { ...process.env, DATA_DIR: s.dataDir, APP_ENCRYPTION_KEY: s.encryptionKey, PUBLIC_URL: s.publicUrl, NODE_ENV: '' },
    encoding: 'utf8',
  });
}

/** Lien d'invitation créé par la CLI du serveur. */
export function cliInvite(role: 'admin' | 'user'): string {
  const out = cli(['invite', '--role', role]);
  const m = out.match(/https?:\/\/\S+\/invitation#[A-Za-z0-9_-]{43}/);
  if (!m) throw new Error(`Lien d'invitation absent de la sortie de la CLI :\n${out}`);
  return m[0];
}

export const tokenOf = (invitationUrl: string): string => invitationUrl.slice(invitationUrl.indexOf('#') + 1);

/** Chemin relatif (`/invitation#…`) d'un lien absolu, pour `page.goto` sur le baseURL du projet. */
export const pathOf = (url: string): string => {
  const u = new URL(url);
  return `${u.pathname}${u.hash}`;
};

/**
 * Accès direct à la base SQLite du serveur, réservé à la simulation du temps qui passe (ex. expiration du mode
 * sensible de 10 minutes). Jamais pour fabriquer des données (la bibliothèque de batch cooking est alimentée par les
 * vraies fonctions de service, voir scripts/seed-batch-library.ts).
 */
export function withServerDb<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(join(serverState().dataDir, 'fitwebapp.db'));
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return fn(db);
  } finally {
    db.close();
  }
}

/** Simule l'expiration du mode sensible (réauthentification de plus de 10 minutes) pour toutes les sessions du compte. */
export function expireReauth(username: string): void {
  withServerDb((db) =>
    db
      .prepare('UPDATE auth_sessions SET reauth_at = NULL WHERE user_id = (SELECT id FROM users WHERE username = ?)')
      .run(username),
  );
}

// ───────────── TOTP (RFC 6238 : SHA-1, 6 chiffres, pas de 30 s) ─────────────

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Decode(input: string): Buffer {
  const clean = input.replace(/[\s=-]/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) throw new Error(`Caractère base32 invalide : ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin = (hmac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(bin).padStart(6, '0');
}

const STEP_MS = 30_000;
const currentStep = () => Math.floor(Date.now() / STEP_MS);

// ───────────── Comptes de test ─────────────

export interface TestAccount {
  username: string;
  password: string | null;
  displayName: string;
  totpSecret: string | null;
  recoveryCodes: string[];
  /** Dernier pas TOTP accepté par le serveur (anti-rejeu). */
  lastStep: number;
}

function accountsFile(): string {
  return join(runDir, `accounts-${portOf(baseUrl())}.json`);
}

type AccountStore = Record<string, TestAccount & { session?: string }>;

function readStore(): AccountStore {
  const f = accountsFile();
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as AccountStore) : {};
}

function writeStore(store: AccountStore): void {
  writeFileSync(accountsFile(), `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
}

/** Mémorise un compte (et éventuellement son cookie de session) pour les tests suivants. */
export function saveAccount(key: string, account: TestAccount, session?: string | null): void {
  const store = readStore();
  store[key] = { ...account, ...(session ? { session } : session === null ? {} : { session: store[key]?.session }) };
  writeStore(store);
}

export function loadAccount(key: string): (TestAccount & { session?: string }) | null {
  return readStore()[key] ?? null;
}

/**
 * Code TOTP jamais encore utilisé pour ce compte. Le serveur accepte le pas courant ±1 et refuse tout pas déjà
 * consommé : on prend max(pas courant, dernier + 1) et on attend si ce pas est encore trop loin dans le futur.
 */
export async function nextTotp(account: TestAccount, key?: string): Promise<string> {
  if (!account.totpSecret) throw new Error(`Le compte ${account.username} n'a pas de TOTP.`);
  if (key) account.lastStep = Math.max(account.lastStep, loadAccount(key)?.lastStep ?? 0);
  const step = Math.max(currentStep(), account.lastStep + 1);
  while (step > currentStep() + 1) {
    await new Promise((r) => setTimeout(r, Math.min(5_000, (step - 1) * STEP_MS - Date.now() + 200)));
  }
  account.lastStep = step;
  if (key) saveAccount(key, account);
  return totpCode(account.totpSecret, step);
}

let seq = 0;
/** Nom d'utilisateur unique (3–32 caractères `[a-z0-9._-]`). */
export function uniqueUsername(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}${seq}${randomBytes(2).toString('hex')}`.slice(0, 32);
}

async function newApi(): Promise<APIRequestContext> {
  return playwrightRequest.newContext({ baseURL: baseUrl(), extraHTTPHeaders: CSRF_HEADERS });
}

/**
 * Crée un compte complet par l'API (invitation CLI → acceptation avec mot de passe → TOTP → codes de secours).
 * Renvoie le compte (session de création fermée).
 */
export async function createAccountViaApi(opts: { role?: 'user' | 'admin'; prefix?: string; displayName?: string } = {}): Promise<TestAccount> {
  const url = cliInvite(opts.role ?? 'user');
  const api = await newApi();
  try {
    const account: TestAccount = {
      username: uniqueUsername(opts.prefix ?? 'e2e'),
      password: PASSWORD,
      displayName: opts.displayName ?? 'Testeur E2E',
      totpSecret: null,
      recoveryCodes: [],
      lastStep: 0,
    };
    const accepted = await api.post('/api/invitations/accept', {
      data: { token: tokenOf(url), username: account.username, display_name: account.displayName, password: account.password },
    });
    expect(accepted.status(), await accepted.text()).toBe(200);
    const created = (await accepted.json()) as MeResponse;
    // Phase 10 : 2FA facultative pour un `user` (session pleine), obligatoire pour un admin ; consentement à donner.
    expect(created.needs_2fa_setup).toBe((opts.role ?? 'user') !== 'user');
    expect(created.needs_consent).toBe(true);
    // Les comptes de test gardent un TOTP (connexion mot de passe + code, réauthentification).
    const setup = await api.post('/api/account/totp/setup', { data: {} });
    expect(setup.status()).toBe(200);
    account.totpSecret = ((await setup.json()) as TotpSetupResponse).secret;
    const enabled = await api.post('/api/account/totp/enable', { data: { code: await nextTotp(account) } });
    expect(enabled.status(), await enabled.text()).toBe(200);
    account.recoveryCodes = ((await enabled.json()) as RecoveryCodesResponse).recovery_codes;
    expect(account.recoveryCodes).toHaveLength(10);
    await acceptConsentApi(api);
    await api.post('/api/auth/logout');
    return account;
  } finally {
    await api.dispose();
  }
}

/** Consentement (CGU + données de santé, version courante) via l'API, pour la session du contexte donné. */
export async function acceptConsentApi(request: APIRequestContext): Promise<void> {
  const config = (await (await request.get('/api/public/config')).json()) as PublicConfig;
  const res = await request.post('/api/account/consent', {
    headers: CSRF_HEADERS,
    data: { legal_version: config.legal_version, consent_health_data: true },
  });
  expect(res.status(), await res.text()).toBe(200);
  expect(((await res.json()) as MeResponse).needs_consent).toBe(false);
}

/** Écran de consentement (compte sans consentement ou nouvelle version des CGU) : cases puis « Accepter ». */
export async function acceptConsentUi(page: Page, screenshot?: string): Promise<void> {
  const gate = page.getByTestId('consent-gate');
  await expect(gate).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toHaveCount(0);
  if (screenshot) await shot(page, screenshot, { fullPage: true });
  await page.getByTestId('consent-terms').click();
  await page.getByTestId('consent-health').click();
  await page.getByTestId('consent-submit').click();
  await expect(gate).toBeHidden();
}

/** Connexion par l'API (mot de passe + TOTP) dans le contexte donné ; le cookie de session y est déposé. */
export async function apiLogin(request: APIRequestContext, account: TestAccount, key?: string): Promise<MeResponse> {
  const res = await request.post('/api/auth/login', {
    headers: CSRF_HEADERS,
    data: { username: account.username, password: account.password },
  });
  expect(res.status(), await res.text()).toBe(200);
  const body = (await res.json()) as LoginResponse;
  if (body.status === 'ok') return body.me;
  const totp = await request.post('/api/auth/login/totp', {
    headers: CSRF_HEADERS,
    data: { ticket: body.ticket, code: await nextTotp(account, key) },
  });
  expect(totp.status(), await totp.text()).toBe(200);
  return (await totp.json()) as MeResponse;
}

async function sessionCookie(context: BrowserContext): Promise<string | null> {
  const c = (await context.cookies(baseUrl())).find((x) => x.name === 'fw_session');
  return c?.value ?? null;
}

/**
 * Connexion par le formulaire : nom d'utilisateur + mot de passe, puis code TOTP (étape intermédiaire).
 * Termine connecté (accueil, onboarding ou assistant 2FA selon le compte).
 */
export async function loginWithPasswordUi(page: Page, account: TestAccount, key?: string): Promise<void> {
  await page.goto('/connexion');
  const usePassword = page.getByTestId('login-use-password');
  const username = page.getByTestId('login-username');
  await expect(usePassword.or(username)).toBeVisible();
  if (await usePassword.isVisible()) await usePassword.click();
  await username.fill(account.username);
  await page.getByTestId('login-password').fill(account.password ?? '');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('totp-input')).toBeVisible();
  await page.getByTestId('totp-input').fill(await nextTotp(account, key));
  await expect(page).not.toHaveURL(/\/connexion$/);
}

// ───────────── Compte principal (specs fonctionnelles) ─────────────

const MAIN = 'main';

/** Compte utilisé par les specs fonctionnelles (nutrition, entraînement…), créé à la première utilisation. */
export async function mainAccount(key: string = MAIN): Promise<TestAccount> {
  const existing = loadAccount(key);
  if (existing) return existing;
  const account = await createAccountViaApi({
    prefix: key === MAIN ? 'principal' : key,
    displayName: key === MAIN ? 'Testeur principal' : `Testeur ${key}`,
  });
  saveAccount(key, account, null);
  return account;
}

/**
 * Connexion du compte principal (ou du compte `account`, propre à une spec qui modifie des réglages globaux comme
 * les préférences). Le cookie de session est réutilisé d'un test à l'autre (une connexion par
 * mot de passe + TOTP par test consommerait un pas TOTP de 30 s à chaque fois). Si le profil n'est pas encore
 * configuré, l'onboarding est fait via l'API (sauf `onboard: false` : on s'arrête sur /bienvenue). Termine sur l'accueil.
 */
export async function login(page: Page, opts: { onboard?: boolean; account?: string } = {}): Promise<void> {
  const key = opts.account ?? MAIN;
  const account = await mainAccount(key);
  const cached = loadAccount(key)?.session;
  let ok = false;
  if (cached) {
    await page.context().addCookies([{ name: 'fw_session', value: cached, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
    ok = (await page.request.get('/api/auth/me')).status() === 200;
  }
  if (!ok) {
    await page.context().clearCookies();
    await apiLogin(page.request, account, key);
    saveAccount(key, { ...account, lastStep: loadAccount(key)?.lastStep ?? account.lastStep }, await sessionCookie(page.context()));
  }
  const me = (await (await page.request.get('/api/auth/me')).json()) as MeResponse;
  if (!me.onboarded) {
    if (opts.onboard === false) {
      await page.goto('/');
      await expect(page).toHaveURL(/\/bienvenue$/);
      return;
    }
    await completeOnboardingApi(page.request);
  }
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  // Laisse finir le chargement (service worker, requêtes) : sous WebKit, une navigation lancée aussitôt après
  // peut échouer avec « WebKit encountered an internal error ».
  await page.waitForLoadState('networkidle');
}

// ───────────── Contexte navigateur supplémentaire (« autre iPhone ») ─────────────

export async function newIphoneContext(
  browser: Browser,
  opts: { deviceScaleFactor?: number; extraHTTPHeaders?: Record<string, string>; serviceWorkers?: 'allow' | 'block' } = {},
): Promise<BrowserContext> {
  const project = test.info().project.use;
  return browser.newContext({
    ...devices['iPhone 14'],
    ...opts,
    baseURL: baseUrl(),
    locale: project.locale,
    timezoneId: project.timezoneId,
  });
}

// ───────────── Captures d'écran (facultatives) ─────────────

/** Dossier des captures (variable E2E_SCREENSHOTS_DIR) ; captures prises sous Chromium uniquement. */
export const SCREENSHOTS_DIR = process.env.E2E_SCREENSHOTS_DIR ?? null;

export async function shot(page: Page, name: string, opts: { fullPage?: boolean } = {}): Promise<void> {
  if (!SCREENSHOTS_DIR || test.info().project.use.browserName !== 'chromium') return;
  // Le toast d'installation hors ligne (premier chargement) masquerait le contenu.
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(450); // fin des animations (feuilles, toasts)
  const path = join(SCREENSHOTS_DIR, `${name}.png`);
  if (!opts.fullPage) {
    await page.screenshot({ path });
    return;
  }
  // Page entière : fenêtre agrandie à la hauteur du contenu (la barre de navigation fixe reste en bas,
  // contrairement à `fullPage`, qui la dessine au milieu de la capture).
  const viewport = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
  await page.waitForTimeout(300);
  await page.screenshot({ path });
  await page.setViewportSize(viewport);
}

// ───────────── Passkeys : authentificateur WebAuthn virtuel (Chromium) ─────────────

export interface VirtualAuthenticator {
  cdp: CDPSession;
  authenticatorId: string;
}

/** Ajoute un authentificateur de plateforme virtuel (Face ID simulé, vérification de l'utilisateur réussie). */
export async function addVirtualAuthenticator(page: Page): Promise<VirtualAuthenticator> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  return { cdp, authenticatorId };
}

export async function virtualCredentialCount(a: VirtualAuthenticator): Promise<number> {
  const { credentials } = await a.cdp.send('WebAuthn.getCredentials', { authenticatorId: a.authenticatorId });
  return credentials.length;
}

// ───────────── Réauthentification ─────────────

/** Remplit la feuille « Confirmez votre identité » (mot de passe + TOTP, ou passkey si `passkey`). */
export async function confirmIdentity(page: Page, account: TestAccount, opts: { passkey?: boolean; key?: string } = {}): Promise<void> {
  const sheet = page.getByTestId('reauth-sheet');
  await expect(sheet).toBeVisible();
  if (opts.passkey) {
    await sheet.getByTestId('reauth-passkey').click();
  } else {
    await sheet.getByTestId('reauth-password').fill(account.password ?? '');
    await sheet.getByTestId('reauth-code').fill(await nextTotp(account, opts.key));
    await sheet.getByTestId('reauth-submit').click();
  }
  await expect(sheet).toBeHidden();
}

// ───────────── Profil / dates ─────────────

/** Profil de référence : homme, 30 ans, 180 cm, 80 kg, modérément actif, perte 0,5 kg/sem → 2210 kcal. */
export const REFERENCE_PROFILE: Omit<ProfileInput, 'birth_date'> = {
  sex: 'male',
  height_cm: 180,
  weight_kg: 80,
  activity_level: 'moderate',
  goal: 'lose',
  weekly_rate_kg: 0.5,
  targets_mode: 'auto',
};

/** Date 'YYYY-MM-DD' en heure locale (Europe/Zurich dans les E2E). */
export function localISO(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Date du jour décalée de `days` jours (heure locale). */
export function daysAgoISO(days: number, now = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return localISO(d);
}

/** Date de naissance donnant exactement `age` ans aujourd'hui (anniversaire passé depuis ~2 mois). */
export function birthDateForAge(age: number, now = new Date()): string {
  const d = new Date(now);
  d.setMonth(d.getMonth() - 2);
  d.setFullYear(d.getFullYear() - age);
  return localISO(d);
}

/** Supprime les séparateurs de milliers (espace fine, espace insécable, apostrophe) : « 2 210 » → « 2210 ». */
export const digitsOnly = (s: string | null): string => (s ?? '').replace(/[\s  '’]/g, '');

/** Onboarding via l'API (rapide, pour les tests qui n'en vérifient pas l'écran). */
export async function completeOnboardingApi(request: APIRequestContext): Promise<void> {
  const res = await request.put('/api/profile', {
    headers: CSRF_HEADERS,
    data: { ...REFERENCE_PROFILE, birth_date: birthDateForAge(30) },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Onboarding complet via l'assistant (page /bienvenue). Termine sur l'accueil. */
export async function completeOnboarding(page: Page): Promise<void> {
  if (!/\/bienvenue$/.test(page.url())) await page.goto('/bienvenue');
  await page.getByTestId('onb-sex-male').click();
  await page.getByTestId('onb-birthdate').fill(birthDateForAge(30));
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-height').fill('180');
  await page.getByTestId('onb-weight').fill('80');
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-activity-moderate').click();
  await page.getByTestId('onb-next').click();
  await page.getByTestId('onb-goal-lose').click();
  await page.getByTestId('onb-rate-0.5').click();
  await page.getByTestId('onb-next').click();
  await expect(page.getByTestId('onb-summary-kcal')).toBeVisible();
  await page.getByTestId('onb-finish').click();
  await expect(page).toHaveURL(/\/$/);
  await skipTour(page);
}

/** Phase 22 : la visite guidée s'ouvre après l'accueil (compte neuf) ; on la passe. */
export async function skipTour(page: Page): Promise<void> {
  const skip = page.getByTestId('tour-skip');
  await expect(skip).toBeVisible();
  await skip.click();
  await expect(page.getByTestId('guided-tour')).toBeHidden();
}
