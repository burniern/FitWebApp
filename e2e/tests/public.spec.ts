import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import type { AdminUser, MeResponse, PublicConfig } from '../../shared/types';
import {
  acceptConsentUi,
  addVirtualAuthenticator,
  cli,
  completeOnboardingApi,
  confirmIdentity,
  createAccountViaApi,
  CSRF_HEADERS,
  loginWithPasswordUi,
  newIphoneContext,
  PASSWORD,
  saveAccount,
  SCREENSHOTS_DIR,
  shot,
  uniqueUsername,
  withServerDb,
  type TestAccount,
} from './helpers';

/**
 * Phase 10 : ouverture au public (docs/LANCEMENT_PUBLIC.md), contre un serveur SANS Resend ni Turnstile (mode
 * « amis ») et sans clé Anthropic, réseau bloqué. Scénario enchaîné :
 * super admin (promu par la CLI) → tableau de bord + Configuration → code d'invitation → inscription sur code
 * (code à usages) → ouverture des inscriptions → inscription libre par mot de passe (consentements, âge < 18 refusé)
 * → connexion par e-mail sans 2FA → consentement après changement de version des CGU → IA indisponible (alternatives,
 * aucun bouton mort) → Soutenir « bientôt » → statut « Soutien » et lien de réinitialisation affiché au super admin
 * → utilisateur ordinaire sans accès → inscription par passkey (Chromium).
 *
 * Chaque « iPhone » a sa propre adresse IP (en-tête CF-Connecting-IP, cru depuis la boucle locale) : la limite de
 * 3 inscriptions par jour et par IP s'applique comme en production.
 */
test.describe.configure({ mode: 'serial' });

const SUPER_KEY = 'superadmin-public';
const ctxOptions = SCREENSHOTS_DIR ? { deviceScaleFactor: 2 } : {};
let ipSeq = 10;

let superCtx: BrowserContext;
let sa: Page;
let superAccount: TestAccount;
let inviteCode = '';
let userCtx: BrowserContext;
let user: Page;
let userEmail = '';
let userName = '';
let external: string[] = [];

/** « iPhone » d'un visiteur : IP propre, aucune requête hors de la boucle locale (Turnstile, polices…) n'est permise. */
async function visitor(browser: Browser, opts: { serviceWorkers?: 'block' } = {}): Promise<BrowserContext> {
  ipSeq += 1;
  const ctx = await newIphoneContext(browser, { ...ctxOptions, ...opts, extraHTTPHeaders: { 'CF-Connecting-IP': `198.51.100.${ipSeq}` } });
  await ctx.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, async (route) => {
    external.push(route.request().url());
    await route.abort();
  });
  return ctx;
}

async function config(page: Page): Promise<PublicConfig> {
  return (await (await page.request.get('/api/public/config')).json()) as PublicConfig;
}

/** Ouvre la feuille de réauthentification si le mode sensible a expiré. */
async function reauthIfAsked(page: Page): Promise<void> {
  const sheet = page.getByTestId('reauth-sheet');
  if (await sheet.isVisible({ timeout: 1500 }).catch(() => false)) await confirmIdentity(page, superAccount, { key: SUPER_KEY });
}

async function openSuperTab(tab: 'dashboard' | 'settings' | 'users' | 'invites'): Promise<void> {
  if (!/\/superadmin$/.test(sa.url())) await sa.goto('/superadmin');
  await reauthIfAsked(sa);
  await sa.getByTestId(`sa-tab-${tab}`).click();
}

/** Remplit le formulaire d'inscription (méthode mot de passe sauf `passkey`). */
async function fillSignup(
  page: Page,
  f: { email: string; username: string; birthYear: number; password?: boolean; code?: string; consents?: boolean },
): Promise<void> {
  await page.getByTestId('signup-email').fill(f.email);
  await page.getByTestId('signup-username').fill(f.username);
  await page.getByTestId('signup-display-name').fill('Léa Public');
  await page.getByTestId('signup-birth-year').fill(String(f.birthYear));
  if (f.password !== false) {
    const choose = page.getByTestId('signup-choose-password');
    if (await choose.count()) await choose.click();
    await page.getByTestId('signup-password').fill(PASSWORD);
  }
  if (f.code !== undefined) await page.getByTestId('signup-invite-code').fill(f.code);
  if (f.consents !== false) {
    await page.getByTestId('signup-terms').click();
    await page.getByTestId('signup-health-consent').click();
  }
}

const thisYear = () => new Date().getFullYear();

test.beforeAll(async ({ browser }) => {
  external = [];
  superCtx = await newIphoneContext(browser, ctxOptions);
  sa = await superCtx.newPage();
});

test.afterAll(async () => {
  await userCtx?.close();
  await superCtx?.close();
});

test('serveur « amis » : ni Turnstile ni e-mails, inscription sur invitation par défaut, CSP sans Cloudflare', async ({ page }) => {
  const c = await config(page);
  // Mode par défaut (SIGNUP_MODE absent) tant que le super admin ne l'a pas changé (rejeu de la spec : déjà « open »).
  const saved = withServerDb((db) => db.prepare("SELECT value FROM platform_settings WHERE key = 'signup_mode'").get());
  if (!saved) expect(c.signup_mode).toBe('invite_only');
  expect(c).toMatchObject({ turnstile_site_key: null, emails_enabled: false, ai_enabled: false, min_age: 18, donation_links: [] });
  expect(c.recipe_image_hosts).toContain('*.marmiton.org');
  const csp = (await page.request.get('/api/public/config')).headers()['content-security-policy']!;
  expect(csp).not.toContain('challenges.cloudflare.com');
  expect(csp).toMatch(/img-src 'self' data: blob: https:\/\/\*\.750g\.com/);
});

test('super admin (promu par la CLI) : tableau de bord, bloc Configuration, code d’invitation à usages', async () => {
  superAccount = await createAccountViaApi({ role: 'admin', prefix: 'super', displayName: 'Super Admin' });
  expect(cli(['promote', '--role', 'superadmin', superAccount.username])).toContain('superadmin');
  saveAccount(SUPER_KEY, superAccount);
  await loginWithPasswordUi(sa, superAccount, SUPER_KEY);
  await completeOnboardingApi(sa.request);

  await sa.goto('/profil');
  await sa.getByTestId('superadmin-link').click();
  await expect(sa).toHaveURL(/\/superadmin$/);
  await reauthIfAsked(sa);
  await expect(sa.getByTestId('sa-dashboard')).toBeVisible();
  await expect(sa.getByTestId('sa-stat-users')).toHaveText(/\d/);
  const health = sa.getByTestId('sa-health');
  await expect(health.getByTestId('sa-health-emails')).toContainText('À configurer');
  await expect(health.getByTestId('sa-health-emails')).toContainText('RESEND_API_KEY');
  await expect(health.getByTestId('sa-health-turnstile')).toContainText('Anti-robots');
  await expect(health.getByTestId('sa-health-turnstile')).toContainText('À configurer');
  await expect(health.getByTestId('sa-health-ai')).toContainText('ANTHROPIC_API_KEY');
  await expect(health.getByTestId('sa-health-cloudflare_access')).toContainText('Retiré');
  await shot(sa, 'p10-superadmin-tableau-de-bord', { fullPage: true });

  await openSuperTab('settings');
  await expect(sa.getByTestId('sa-signup-mode')).toHaveValue('invite_only');
  await shot(sa, 'p10-superadmin-reglages', { fullPage: true });

  await openSuperTab('invites');
  await sa.getByTestId('sa-invite-uses').fill('2');
  await sa.getByTestId('sa-invite-create').click();
  const code = sa.getByTestId('sa-invite-code');
  await expect(code).toBeVisible();
  inviteCode = (await code.textContent())!.trim();
  expect(inviteCode).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  await shot(sa, 'p10-superadmin-codes');
  await sa.keyboard.press('Escape');
  await expect(sa.getByTestId('sa-invite-item').first()).toContainText('2');
});

test('mode invitation : code obligatoire, code à 2 usages puis épuisé', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await page.goto('/connexion');
  await expect(page.getByTestId('signup-link')).toHaveText('J’ai un code d’invitation');
  await page.getByTestId('signup-link').click();
  await expect(page.getByRole('heading', { name: 'Inscription sur invitation' })).toBeVisible();
  await expect(page.getByTestId('turnstile')).toHaveCount(0);

  const u1 = uniqueUsername('invite');
  await fillSignup(page, { email: `${u1}@example.ch`, username: u1, birthYear: 1990 });
  await page.getByTestId('signup-submit').click();
  await expect(page.getByText('Saisissez votre code d’invitation.')).toBeVisible();
  // Le serveur l'exige aussi.
  const noCode = await page.request.post('/api/auth/signup', {
    headers: CSRF_HEADERS,
    data: { email: `x-${u1}@example.ch`, username: `x${u1}`.slice(0, 32), display_name: 'X', password: PASSWORD, birth_year: 1990, accept_terms: true, consent_health_data: true },
  });
  expect(noCode.status()).toBe(400);
  expect(await noCode.text()).toContain('sur invitation');

  await page.getByTestId('signup-invite-code').fill(inviteCode.toLowerCase().replace(/-/g, ' '));
  await page.getByTestId('signup-submit').click();
  // Consentements donnés à l'inscription, e-mails désactivés : directement l'assistant de profil.
  await expect(page).toHaveURL(/\/bienvenue$/);
  const me = (await (await page.request.get('/api/auth/me')).json()) as MeResponse;
  expect(me).toMatchObject({ needs_2fa_setup: false, needs_consent: false, needs_email_verification: false, user: { role: 'user', email: `${u1}@example.ch` } });
  await ctx.close();

  // 2e usage (autre iPhone), puis code épuisé.
  const ctx2 = await visitor(browser);
  const signupWith = async (n: string) =>
    ctx2.request.post('/api/auth/signup', {
      headers: CSRF_HEADERS,
      data: { email: `${n}@example.ch`, username: n, display_name: 'Ami', password: PASSWORD, birth_year: 1985, invite_code: inviteCode, accept_terms: true, consent_health_data: true },
    });
  expect((await signupWith(uniqueUsername('ami'))).status()).toBe(201);
  const third = await signupWith(uniqueUsername('ami'));
  expect(third.status()).toBe(400);
  expect(await third.text()).toContain('épuisé');
  await ctx2.close();
});

test('le super admin ouvre les inscriptions', async () => {
  await openSuperTab('settings');
  await sa.getByTestId('sa-signup-mode').selectOption('open');
  await sa.getByTestId('sa-settings-save').click();
  await expect(sa.getByText('Réglages enregistrés.')).toBeVisible();
  await expect.poll(async () => (await config(sa)).signup_mode).toBe('open');
});

test('inscription libre par mot de passe : âge < 18 refusé, consentements obligatoires, puis connexion par e-mail sans 2FA', async ({ browser }) => {
  userCtx = await visitor(browser);
  user = await userCtx.newPage();
  await user.goto('/connexion');
  await expect(user.getByTestId('signup-link')).toHaveText('Créer un compte');
  await user.getByTestId('signup-link').click();
  await expect(user).toHaveURL(/\/inscription$/);
  await expect(user.getByRole('heading', { name: 'Créer un compte' })).toBeVisible();

  userName = uniqueUsername('lea');
  userEmail = `Lea.${userName}+fit@Example.ch`;
  // Âge < 18 : refus côté interface…
  await fillSignup(user, { email: userEmail, username: userName, birthYear: thisYear() - 16, consents: false });
  await user.getByTestId('signup-submit').click();
  await expect(user.getByText(/réservée aux personnes de 18 ans et plus/)).toBeVisible();
  await expect(user.getByText(/Acceptez les conditions d’utilisation/).first()).toBeVisible();
  await expect(user.getByText(/Votre accord est nécessaire/).first()).toBeVisible();
  await shot(user, 'p10-inscription', { fullPage: true });
  // … et côté serveur (aucun compte créé).
  const minor = await user.request.post('/api/auth/signup', {
    headers: CSRF_HEADERS,
    data: { email: 'mineur@example.ch', username: uniqueUsername('mineur'), display_name: 'Mineur', password: PASSWORD, birth_year: thisYear() - 17, accept_terms: true, consent_health_data: true },
  });
  expect(minor.status()).toBe(400);
  expect(await minor.text()).toContain('18 ans');
  const noHealth = await user.request.post('/api/auth/signup', {
    headers: CSRF_HEADERS,
    data: { email: 'sans@example.ch', username: uniqueUsername('sans'), display_name: 'Sans', password: PASSWORD, birth_year: 1990, accept_terms: true, consent_health_data: false },
  });
  expect(noHealth.status()).toBe(400);

  await user.getByTestId('signup-birth-year').fill('1991');
  await user.getByTestId('signup-terms').click();
  await user.getByTestId('signup-health-consent').click();
  await user.getByTestId('signup-submit').click();
  await expect(user).toHaveURL(/\/bienvenue$/);
  await completeOnboardingApi(user.request);

  // Déconnexion puis connexion par e-mail (écrit autrement) + mot de passe : aucune étape TOTP (2FA facultative).
  await user.goto('/profil');
  await user.getByTestId('logout').click();
  await expect(user).toHaveURL(/\/connexion$/);
  const usePassword = user.getByTestId('login-use-password');
  if (await usePassword.isVisible()) await usePassword.click();
  // Mode « e-mails désactivés » : pas de « Mot de passe oublié ? », mais l'indication de contacter l'administrateur.
  await expect(user.getByTestId('forgot-link')).toHaveCount(0);
  await expect(user.getByTestId('forgot-contact-admin')).toBeVisible();
  await shot(user, 'p10-connexion');
  await user.getByTestId('login-username').fill(`  lea.${userName}@EXAMPLE.ch`);
  await user.getByTestId('login-password').fill(PASSWORD);
  await user.getByTestId('login-submit').click();
  await expect(user.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await expect(user.getByTestId('totp-input')).toHaveCount(0);
  const me = (await (await user.request.get('/api/auth/me')).json()) as MeResponse;
  expect(me).toMatchObject({ needs_2fa_setup: false, user: { username: userName, totp_enabled: false, passkey_count: 0, email_verified: false } });
  // /mot-de-passe-oublie explique que la fonction n'est pas disponible.
  await user.goto('/mot-de-passe-oublie');
  await expect(user.getByTestId('forgot-disabled')).toBeVisible();
});

test('nouvelle version des CGU : écran de consentement bloquant, API 403 CONSENT_REQUIRED, puis acceptation', async () => {
  // Simule le changement de LEGAL_VERSION (ou un compte créé avant la phase 10) : version acceptée périmée.
  withServerDb((db) => db.prepare("UPDATE users SET consent_version = '2025-01-01' WHERE username = ?").run(userName));
  await user.goto('/');
  await expect(user.getByTestId('consent-gate')).toBeVisible();
  const blocked = await user.request.get('/api/profile');
  expect(blocked.status()).toBe(403);
  expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('CONSENT_REQUIRED');
  // Pages légales lisibles depuis l'écran.
  await expect(user.getByTestId('legal-link-conditions').first()).toBeVisible();
  await user.getByTestId('consent-submit').click();
  await expect(user.getByTestId('consent-gate')).toBeVisible(); // cases non cochées : rien n'est envoyé
  await acceptConsentUi(user, 'p10-consentement');
  await expect(user.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  expect((await user.request.get('/api/profile')).status()).toBe(200);
});

test('pages légales publiques (modèles à faire valider)', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  for (const slug of ['conditions', 'confidentialite', 'mentions', 'avertissement-medical']) {
    await page.goto(`/legal/${slug}`);
    await expect(page.getByTestId(`legal-${slug}`)).toBeVisible();
    await expect(page.getByTestId('legal-draft')).toBeVisible();
  }
  await page.goto('/legal/confidentialite');
  await shot(page, 'p10-page-legale');
  await ctx.close();
});

test('IA indisponible (aucune clé) : fonctions IA masquées, alternatives visibles, aucun bouton mort', async () => {
  await user.goto('/journal/ajouter');
  for (const t of ['search', 'scan', 'manual', 'favorites']) await expect(user.getByTestId(`add-tab-${t}`)).toBeVisible();
  await expect(user.getByTestId('add-tab-photo')).toHaveCount(0);
  await user.getByTestId('add-tab-manual').click();
  await expect(user.getByTestId('add-tab-manual')).toHaveAttribute('aria-selected', 'true');

  await user.goto('/entrainement/programmes');
  await expect(user.getByTestId('program-new')).toBeVisible();
  await expect(user.getByTestId('program-generate')).toHaveCount(0);
  // Accès direct à la génération : alternatives sans IA, qui fonctionnent.
  await user.goto('/entrainement/programmes/generer');
  await expect(user.getByTestId('ai-alternative-builtin')).toBeVisible();
  await expect(user.getByTestId('ai-alternative-custom')).toBeVisible();
  await shot(user, 'p10-ia-programme-sans-cle');
  await user.getByTestId('ai-alternative-custom').click();
  await expect(user).toHaveURL(/\/entrainement\/programmes\/nouveau$/);
  // Le serveur refuse proprement (503 AI_DISABLED) sans rien appeler.
  const gen = await user.request.post('/api/ai/generate-program', { headers: CSRF_HEADERS, data: { days_per_week: 3 } });
  expect(gen.status()).toBe(503);
  expect(((await gen.json()) as { error: { code: string } }).error.code).toBe('AI_DISABLED');
});

test('IA visible mais à quota épuisé : onglet Photo et programme atténués, alternatives directes', async ({ browser }) => {
  // Capacité simulée côté navigateur (le serveur E2E n'a pas de clé : raison « quota » impossible à atteindre).
  // Service worker bloqué : sous WebKit, Playwright n'intercepte pas les requêtes émises par le service worker.
  const ctx = await visitor(browser, { serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const login = await page.request.post('/api/auth/login', { headers: CSRF_HEADERS, data: { username: userEmail, password: PASSWORD } });
  expect(login.status(), await login.text()).toBe(200);
  const resets = new Date(Date.now() + 3 * 86_400_000).toISOString();
  await page.route('**/api/auth/me', async (route) => {
    const res = await route.fetch();
    const me = (await res.json()) as MeResponse;
    const status = (feature: 'photo' | 'program') => ({
      available: false, tier: 'free' as const, used: feature === 'photo' ? 3 : 1, limit: feature === 'photo' ? 3 : 1,
      period: feature === 'photo' ? ('week' as const) : ('month' as const), resets_at: resets, reason: 'quota' as const,
    });
    await route.fulfill({ response: res, json: { ...me, ai_features: { photo: status('photo'), program: status('program') } } });
  });
  await page.goto('/journal/ajouter');
  await page.getByTestId('add-tab-photo').click();
  const panel = page.getByTestId('ai-unavailable');
  await expect(panel).toContainText('Plus d’analyses cette semaine');
  for (const k of ['search', 'scan', 'manual', 'favorites']) await expect(panel.getByTestId(`ai-alternative-${k}`)).toBeVisible();
  await expect(page.getByTestId('ai-supporter-hint')).toBeVisible();
  await shot(page, 'p10-ia-photo-indisponible');
  await panel.getByTestId('ai-alternative-manual').click();
  await expect(page.getByTestId('add-tab-manual')).toHaveAttribute('aria-selected', 'true');

  await page.goto('/entrainement/programmes/generer');
  await expect(page.getByTestId('ai-unavailable')).toBeVisible();
  await shot(page, 'p10-ia-programme-indisponible');
  await ctx.close();
});

test('page Soutenir : dons « bientôt » (aucun lien configuré)', async () => {
  await user.goto('/profil');
  await user.getByTestId('support-link').click();
  await expect(user).toHaveURL(/\/soutenir$/);
  await expect(user.getByTestId('support-page')).toContainText('bientôt');
  await expect(user.locator('[data-testid^="support-donate-"]')).toHaveCount(0);
  await expect(user.getByTestId('support-status')).toHaveCount(0);
  await shot(user, 'p10-soutenir');
});

test('super admin : don saisi (statut « Soutien »), lien de réinitialisation affiché à l’écran (sans e-mails)', async () => {
  await openSuperTab('users');
  await sa.getByTestId('sa-user-search').fill(userName);
  await sa.getByTestId('sa-user-search').press('Enter');
  const row = sa.getByTestId('sa-user-item').filter({ hasText: userName });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(`lea.${userName}+fit@example.ch`);
  await shot(sa, 'p10-superadmin-utilisateurs');
  await row.click();
  // Phase 15 : le statut vient d'un don saisi (TWINT), calculé par le serveur (3 mois).
  await sa.getByTestId('sa-donation-amount').fill('20');
  await sa.getByTestId('sa-donation-record').click();
  await expect(sa.getByText('Don enregistré : statut « Soutien » mis à jour.')).toBeVisible();
  await expect(sa.getByTestId('sa-user-supporter-status')).toContainText('Actif jusqu’au');
  // Sans e-mails : pas de bouton d'envoi (il échouerait), le lien est généré et affiché au super admin.
  await expect(sa.getByTestId('sa-user-reset-email')).toHaveCount(0);
  await expect(sa.getByTestId('sa-user-reset-email-disabled')).toBeVisible();
  await sa.getByTestId('admin-user-reset').click();
  await reauthIfAsked(sa);
  const url = sa.getByTestId('admin-reset-url');
  await expect(url).toBeVisible();
  expect((await url.textContent())!.trim()).toMatch(/\/reinitialisation#[A-Za-z0-9_-]{43}$/);
  await shot(sa, 'p10-superadmin-lien-reinitialisation');
  await sa.keyboard.press('Escape');

  // Le lien a révoqué les sessions de l'utilisateur ; aucune réponse de l'utilisateur ne contient le lien.
  expect((await user.request.get('/api/auth/me')).status()).toBe(401);
  const users = (await (await sa.request.get(`/api/superadmin/users?q=${userName}`)).json()) as AdminUser[];
  expect(users[0]!.supporter_until).not.toBeNull();
  // Aucune donnée de santé dans l'espace super admin.
  const stats = await sa.request.get('/api/superadmin/stats');
  expect(await stats.text()).not.toMatch(/weight|kcal|birth|profile/);
});

test('utilisateur ordinaire : aucun accès super admin (interface et API 404)', async ({ browser }) => {
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  const n = uniqueUsername('ordinaire');
  const created = await page.request.post('/api/auth/signup', {
    headers: CSRF_HEADERS,
    data: { email: `${n}@example.ch`, username: n, display_name: 'Ordinaire', password: PASSWORD, birth_year: 1980, accept_terms: true, consent_health_data: true },
  });
  expect(created.status(), await created.text()).toBe(201);
  await completeOnboardingApi(page.request);
  await page.goto('/superadmin');
  await expect(page).toHaveURL(/\/$/);
  await page.goto('/profil');
  await expect(page.getByTestId('support-link')).toBeVisible();
  await expect(page.getByTestId('superadmin-link')).toHaveCount(0);
  await expect(page.getByTestId('admin-link')).toHaveCount(0);
  for (const res of [
    await page.request.get('/api/superadmin/stats'),
    await page.request.get('/api/superadmin/settings'),
    await page.request.get('/api/superadmin/health'),
    await page.request.get('/api/superadmin/users'),
    await page.request.put('/api/superadmin/settings', { headers: CSRF_HEADERS, data: { signup_mode: 'open' } }),
    await page.request.post('/api/superadmin/invite-codes', { headers: CSRF_HEADERS, data: { uses: 5, expires_in_days: 7 } }),
    await page.request.get('/api/admin/users'),
  ]) {
    expect(res.status()).toBe(404);
  }
  await ctx.close();
});

test('inscription par passkey (Face ID simulé) : passkey créée avant tout accès, puis codes de secours', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'Authentificateur WebAuthn virtuel disponible sous Chromium uniquement.');
  const ctx = await visitor(browser);
  const page = await ctx.newPage();
  await addVirtualAuthenticator(page);
  await page.goto('/inscription');
  const n = uniqueUsername('pk');
  await fillSignup(page, { email: `${n}@example.ch`, username: n, birthYear: 1975, password: false });
  await expect(page.getByTestId('signup-choose-passkey')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('signup-submit').click();
  await expect(page).toHaveURL(/\/securite\/configurer$/);
  // Session restreinte tant que la passkey n'existe pas.
  expect((await page.request.get('/api/profile')).status()).toBe(403);
  await page.getByTestId('passkey-name').fill('iPhone de Léa');
  await page.getByTestId('setup-passkey').click();
  await expect(page.getByTestId('recovery-codes')).toBeVisible();
  await page.getByTestId('recovery-ack').check();
  await page.getByTestId('recovery-continue').click();
  await expect(page).toHaveURL(/\/bienvenue$/);
  const me = (await (await page.request.get('/api/auth/me')).json()) as MeResponse;
  expect(me).toMatchObject({ needs_2fa_setup: false, user: { passkey_count: 1, has_password: false } });
  await ctx.close();
});

test('aucune requête hors de la boucle locale (Turnstile non chargé, réseau bloqué)', () => {
  expect(external).toEqual([]);
});
