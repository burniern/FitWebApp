import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { AdminUser, DiaryDay, Food, MeResponse, SessionInfo, WorkoutSummary } from '../../shared/types';
import {
  acceptConsentUi,
  addVirtualAuthenticator,
  apiLogin,
  cliInvite,
  completeOnboardingApi,
  confirmIdentity,
  CSRF_HEADERS,
  expireReauth,
  localISO,
  loginWithPasswordUi,
  newIphoneContext,
  nextTotp,
  pathOf,
  PASSWORD,
  saveAccount,
  SCREENSHOTS_DIR,
  serverState,
  shot,
  tokenOf,
  uniqueUsername,
  virtualCredentialCount,
  type TestAccount,
  type VirtualAuthenticator,
} from './helpers';

/**
 * Phase 7 : comptes multi-utilisateurs (docs/SECURITE.md §5.8). Scénario enchaîné sur deux « iPhone » :
 * amorçage de l'administrateur (passkey sous Chromium avec un authentificateur WebAuthn virtuel ; mot de passe +
 * TOTP sous WebKit, sans WebAuthn virtuel), invitation d'un utilisateur, isolation des données, réauthentification,
 * sessions, désactivation, accès admin refusé, XSS, réinitialisation du mot de passe (2FA conservée).
 */
test.describe.configure({ mode: 'serial' });

const ADMIN_KEY = 'admin';
const USER2_KEY = 'user2';

let adminCtx: BrowserContext;
let admin: Page;
let adminAccount: TestAccount;
let authenticator: VirtualAuthenticator | null = null;
let userCtx: BrowserContext;
let user: Page;
let userAccount: TestAccount;
let adminIds: { weight: number; entry: number; food: number; workout: string };

const ctxOptions = SCREENSHOTS_DIR ? { deviceScaleFactor: 2 } : {};
const today = () => localISO(new Date());

/** Lien d'amorçage du serveur s'il est encore valable (sinon : nouvelle exécution après un échec → CLI). */
async function adminInvitationUrl(page: Page): Promise<string> {
  const url = serverState().bootstrapUrl;
  if (url && (await page.request.get(`/api/invitations/${tokenOf(url)}`)).status() === 200) return url;
  return cliInvite('admin');
}

async function finishRecoveryCodes(page: Page, name: string): Promise<string[]> {
  const list = page.getByTestId('recovery-codes');
  await expect(list).toBeVisible();
  const codes = (await list.locator('li').allTextContents()).map((c) => c.trim());
  expect(codes).toHaveLength(10);
  for (const c of codes) expect(c).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
  await expect(page.getByTestId('recovery-continue')).toBeDisabled();
  await shot(page, name);
  await page.getByTestId('recovery-ack').check();
  await page.getByTestId('recovery-continue').click();
  return codes;
}

test.beforeAll(async ({ browser }) => {
  adminCtx = await newIphoneContext(browser, ctxOptions);
  admin = await adminCtx.newPage();
});

test.afterAll(async () => {
  await userCtx?.close();
  await adminCtx?.close();
});

test('amorçage : le premier administrateur crée son compte avec le lien des journaux du serveur', async ({ browserName }) => {
  const url = await adminInvitationUrl(admin);
  if (browserName === 'chromium') authenticator = await addVirtualAuthenticator(admin);

  await admin.goto(pathOf(url));
  await expect(admin.getByRole('heading', { name: 'Bienvenue sur FitWebApp' })).toBeVisible();
  await expect(admin.getByText(/invité en tant que/)).toContainText('administrateur');
  // Le jeton est retiré de la barre d'adresse (fragment jamais conservé dans l'historique).
  await expect(admin).toHaveURL(/\/invitation$/);

  adminAccount = {
    username: uniqueUsername('chef'),
    password: browserName === 'chromium' ? null : PASSWORD,
    displayName: 'Chef E2E',
    totpSecret: null,
    recoveryCodes: [],
    lastStep: 0,
  };
  await admin.getByTestId('inv-username').fill(adminAccount.username);
  await admin.getByTestId('inv-display-name').fill(adminAccount.displayName);

  if (browserName === 'chromium') {
    // Passkey seule (choix par défaut quand le navigateur la prend en charge).
    await expect(admin.getByTestId('inv-choose-passkey')).toHaveAttribute('aria-checked', 'true');
    await expect(admin.getByTestId('inv-password')).toHaveCount(0);
    await shot(admin, '03-invitation-passkey');
    await admin.getByTestId('inv-submit').click();
    await expect(admin).toHaveURL(/\/securite\/configurer$/);
    await expect(admin.getByTestId('setup-passkey')).toBeVisible();
    await admin.getByTestId('passkey-name').fill('iPhone du chef');
    await admin.getByTestId('setup-passkey').click();
  } else {
    await admin.getByTestId('inv-choose-password').click();
    await admin.getByTestId('inv-password').fill(PASSWORD);
    await admin.getByTestId('inv-submit').click();
    await expect(admin).toHaveURL(/\/securite\/configurer$/);
    const secret = (await admin.getByTestId('totp-secret').textContent())!.replace(/\s/g, '');
    adminAccount.totpSecret = secret;
    await admin.getByTestId('totp-verify-input').fill(await nextTotp(adminAccount));
  }

  adminAccount.recoveryCodes = await finishRecoveryCodes(admin, '06a-codes-de-secours-admin');
  // Phase 10 : consentement (CGU + données de santé) demandé après les codes de secours.
  await acceptConsentUi(admin);
  // Profil nutritionnel pas encore rempli → assistant de bienvenue.
  await expect(admin).toHaveURL(/\/bienvenue$/);
  await completeOnboardingApi(admin.request);

  const me = (await (await admin.request.get('/api/auth/me')).json()) as MeResponse;
  // Phase 10 : l'invitation d'amorçage crée le super administrateur.
  expect(me.user).toMatchObject({ username: adminAccount.username, role: 'superadmin', recovery_codes_left: 10 });
  expect(me.needs_2fa_setup).toBe(false);
  if (authenticator) {
    expect(me.user.passkey_count).toBe(1);
    expect(me.user.has_password).toBe(false);
    expect(await virtualCredentialCount(authenticator)).toBe(1);
  } else {
    expect(me.user.totp_enabled).toBe(true);
  }
  saveAccount(ADMIN_KEY, adminAccount);

  // L'invitation est à usage unique.
  expect((await admin.request.get(`/api/invitations/${tokenOf(url)}`)).status()).toBe(404);
});

test('déconnexion puis connexion par passkey (Face ID simulé)', async ({ browserName }) => {
  test.skip(browserName === 'webkit', 'Pas d’authentificateur WebAuthn virtuel sous WebKit : couvert par mot de passe + TOTP.');
  await admin.goto('/profil');
  await admin.getByTestId('logout').click();
  await expect(admin).toHaveURL(/\/connexion$/);
  expect((await admin.request.get('/api/auth/me')).status()).toBe(401);

  await expect(admin.getByTestId('login-passkey')).toBeVisible();
  await expect(admin.getByTestId('login-use-password')).toBeVisible();
  await shot(admin, '01-connexion');
  await admin.getByTestId('login-passkey').click();
  await expect(admin.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await expect(admin).toHaveURL(/\/$/);

  const sessions = (await (await admin.request.get('/api/account/sessions')).json()) as SessionInfo[];
  expect(sessions.find((s) => s.current)?.auth_method).toBe('passkey');
});

test('l’administrateur invite un utilisateur, qui crée son compte avec mot de passe + TOTP sur un autre iPhone', async ({ browser }) => {
  await admin.goto('/profil');
  await expect(admin.getByTestId('profile-account')).toContainText(adminAccount.displayName);
  await expect(admin.getByTestId('profile-security')).toBeVisible();
  await expect(admin.getByTestId('admin-link')).toBeVisible();
  await shot(admin, '07-profil');
  await admin.getByTestId('admin-link').click();
  await expect(admin).toHaveURL(/\/admin$/);
  await expect(admin.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible();
  await expect(admin.getByTestId('admin-user-item').filter({ hasText: adminAccount.username })).toContainText('vous');
  await shot(admin, '11-admin-utilisateurs', { fullPage: true });

  await admin.getByTestId('admin-tab-invitations').click();
  await admin.getByTestId('admin-invite-create').click();
  await admin.getByTestId('admin-invite-name').fill('Utilisateur Deux');
  await shot(admin, '12a-admin-creation-invitation');
  await admin.getByTestId('admin-invite-submit').click();
  const urlBox = admin.getByTestId('admin-invite-url');
  await expect(urlBox).toBeVisible();
  const url = (await urlBox.textContent())!.trim();
  expect(url).toMatch(/\/invitation#[A-Za-z0-9_-]{43}$/);
  await expect(admin.getByRole('img', { name: 'QR code du lien' })).toBeVisible();
  await shot(admin, '12b-admin-lien-invitation');
  await admin.keyboard.press('Escape');

  // Second iPhone : acceptation de l'invitation.
  userCtx = await newIphoneContext(browser, ctxOptions);
  user = await userCtx.newPage();
  await user.goto(pathOf(url));
  await expect(user.getByText(/invité en tant que/)).toContainText('utilisateur');
  await expect(user.getByTestId('inv-display-name')).toHaveValue('Utilisateur Deux');
  userAccount = {
    username: uniqueUsername('deux'),
    password: PASSWORD,
    displayName: 'Utilisateur Deux',
    totpSecret: null,
    recoveryCodes: [],
    lastStep: 0,
  };
  await user.getByTestId('inv-username').fill(userAccount.username);
  await user.getByTestId('inv-choose-password').click();
  await user.getByTestId('inv-password').fill(PASSWORD);
  await shot(user, '04-invitation-choix-mot-de-passe');
  await user.getByTestId('inv-submit').click();

  // Phase 10 : 2FA facultative pour un utilisateur (aucun assistant imposé) ; consentement exigé avant tout accès.
  await expect(user.getByTestId('consent-gate')).toBeVisible();
  const blocked = await user.request.get('/api/profile');
  expect(blocked.status()).toBe(403);
  expect(((await blocked.json()) as { error: { code: string } }).error.code).toBe('CONSENT_REQUIRED');
  await acceptConsentUi(user);
  await expect(user).toHaveURL(/\/bienvenue$/);
  await completeOnboardingApi(user.request);

  // Activation volontaire du code à 6 chiffres depuis Sécurité (recommandée, pas obligatoire).
  await user.goto('/profil/securite');
  await expect(user.getByTestId('security-2fa-recommend')).toBeVisible();
  await user.getByTestId('totp-enable').click();
  await expect(user.getByTestId('totp-qr')).toBeVisible();
  await shot(user, '05-assistant-totp', { fullPage: true });
  userAccount.totpSecret = (await user.getByTestId('totp-secret').textContent())!.replace(/\s/g, '');
  await user.getByTestId('totp-verify-input').fill(await nextTotp(userAccount));
  userAccount.recoveryCodes = await finishRecoveryCodes(user, '06-codes-de-secours');
  await user.goto('/');
  await expect(user.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  saveAccount(USER2_KEY, userAccount);

  const me = (await (await user.request.get('/api/auth/me')).json()) as MeResponse;
  expect(me.user).toMatchObject({ role: 'user', has_password: true, totp_enabled: true, passkey_count: 0 });
  // Pas de lien d'administration pour un utilisateur.
  await user.goto('/profil');
  await expect(user.getByTestId('profile-security')).toBeVisible();
  await expect(user.getByTestId('admin-link')).toHaveCount(0);
});

test('isolation : l’utilisateur 2 ne voit aucune donnée de l’administrateur (journal, pesées, séances, aliments)', async () => {
  const date = today();
  const post = (path: string, data: unknown) => admin.request.post(path, { headers: CSRF_HEADERS, data });
  const weight = await post('/api/weights', { date, weight_kg: 91.3 });
  expect(weight.status(), await weight.text()).toBeLessThan(300);
  const entry = await post('/api/diary/entries', {
    date,
    meal: 'lunch',
    quantity_g: 250,
    name: 'Repas secret de l’admin',
    per100: { kcal: 120, protein_g: 8, carbs_g: 12, fat_g: 4 },
    origin: 'manual',
  });
  expect(entry.status(), await entry.text()).toBe(201);
  const food = await post('/api/foods', { name: 'Aliment secret de l’admin', kcal: 300, protein_g: 10, carbs_g: 40, fat_g: 10 });
  expect(food.status(), await food.text()).toBe(201);
  const workoutId = crypto.randomUUID();
  const started = new Date(Date.now() - 3_600_000).toISOString();
  const workout = await admin.request.put(`/api/workouts/${workoutId}`, {
    headers: CSRF_HEADERS,
    data: { name: 'Séance secrète de l’admin', status: 'done', started_at: started, ended_at: new Date().toISOString(), sets: [] },
  });
  expect(workout.status(), await workout.text()).toBeLessThan(300);
  adminIds = {
    weight: ((await weight.json()) as { id: number }).id,
    entry: ((await entry.json()) as { id: number }).id,
    food: ((await food.json()) as Food).id,
    workout: workoutId,
  };

  // Listes de l'utilisateur 2 : rien de l'administrateur.
  const weights = (await (await user.request.get('/api/weights')).json()) as Array<{ weight_kg: number }>;
  expect(weights.some((w) => w.weight_kg === 91.3)).toBe(false);
  const day = (await (await user.request.get(`/api/diary/${date}`)).json()) as DiaryDay;
  expect(JSON.stringify(day)).not.toContain('secret');
  const workouts = (await (await user.request.get('/api/workouts')).json()) as WorkoutSummary[];
  expect(workouts.map((w) => w.id)).not.toContain(workoutId);
  const search = await user.request.get(`/api/foods/search?q=${encodeURIComponent('Aliment secret')}`);
  expect(JSON.stringify(await search.json())).not.toContain('secret');

  // Accès direct aux ressources de l'administrateur : 404 (jamais 403).
  expect((await user.request.get(`/api/foods/${adminIds.food}`)).status()).toBe(404);
  expect((await user.request.get(`/api/workouts/${workoutId}`)).status()).toBe(404);
  expect((await user.request.delete(`/api/weights/${adminIds.weight}`, { headers: CSRF_HEADERS })).status()).toBe(404);
  expect((await user.request.delete(`/api/diary/entries/${adminIds.entry}`, { headers: CSRF_HEADERS })).status()).toBe(404);
  // Les données de l'admin sont intactes.
  const adminDay = (await (await admin.request.get(`/api/diary/${date}`)).json()) as DiaryDay;
  expect(JSON.stringify(adminDay)).toContain('Repas secret de l’admin');

  // Interface : journal et historique d'entraînement vides de toute donnée de l'admin.
  await user.goto('/journal');
  await expect(user.getByTestId('journal-add-lunch')).toBeVisible();
  await expect(user.getByText('Repas secret de l’admin')).toHaveCount(0);
  await user.goto('/entrainement/historique');
  await expect(user.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  await expect(user.getByText('Séance secrète de l’admin')).toHaveCount(0);
});

test('action sensible (régénérer les codes de secours) → feuille de réauthentification, puis nouveaux codes', async () => {
  expireReauth(userAccount.username); // simule plus de 10 minutes depuis la dernière confirmation
  await user.goto('/profil/securite');
  await expect(user.getByRole('heading', { level: 1, name: 'Sécurité' })).toBeVisible();
  await expect(user.getByTestId('recovery-left')).toContainText('10');
  await user.getByTestId('recovery-regenerate').click();
  await user.getByTestId('confirm-delete').click(); // « Régénérer »

  const sheet = user.getByTestId('reauth-sheet');
  await expect(sheet).toBeVisible();
  await expect(user.getByTestId('reauth-passkey')).toHaveCount(0); // aucune passkey sur ce compte
  await shot(user, '10-reauthentification');
  // Mauvais code : message en français, la feuille reste ouverte.
  await sheet.getByTestId('reauth-password').fill(PASSWORD);
  await sheet.getByTestId('reauth-code').fill('000000');
  await sheet.getByTestId('reauth-submit').click();
  await expect(sheet.getByRole('alert')).toHaveText('Mot de passe ou code incorrect.');
  await confirmIdentity(user, userAccount, { key: USER2_KEY });

  const list = user.getByTestId('recovery-codes');
  await expect(list).toBeVisible();
  const fresh = (await list.locator('li').allTextContents()).map((c) => c.trim());
  expect(fresh).toHaveLength(10);
  expect(fresh.filter((c) => userAccount.recoveryCodes.includes(c))).toEqual([]);
  await user.getByTestId('recovery-ack').check();
  await user.getByTestId('recovery-continue').click();
  userAccount.recoveryCodes = fresh;
  saveAccount(USER2_KEY, userAccount);
});

test('connexion mot de passe + code sur un 3e appareil, puis révocation de cette session depuis Sécurité', async ({ browser }) => {
  const otherCtx = await newIphoneContext(browser, ctxOptions);
  const other = await otherCtx.newPage();
  await other.goto('/connexion');
  const usePassword = other.getByTestId('login-use-password');
  await expect(usePassword.or(other.getByTestId('login-username'))).toBeVisible();
  if (await usePassword.isVisible()) await usePassword.click();
  await other.getByTestId('login-username').fill(userAccount.username);
  await other.getByTestId('login-password').fill(PASSWORD);
  await other.getByTestId('login-submit').click();
  await expect(other.getByTestId('totp-input')).toBeVisible();
  await expect(other.getByText('Saisissez le code de votre application d’authentification.')).toBeVisible();
  await shot(other, '02-connexion-code-totp');
  await other.getByTestId('totp-input').fill(await nextTotp(userAccount, USER2_KEY));
  await expect(other.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();

  await user.goto('/profil/securite');
  const items = user.getByTestId('session-item');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('Cet appareil');
  await expect(user.getByTestId('audit-item').first()).toBeVisible();
  await shot(user, '09b-securite-utilisateur', { fullPage: true });
  await items.nth(1).getByTestId('session-revoke').click();
  await expect(user.getByText('Appareil déconnecté.')).toBeVisible();
  await expect(items).toHaveCount(1);

  expect((await other.request.get('/api/auth/me')).status()).toBe(401);
  await other.goto('/journal');
  await expect(other).toHaveURL(/\/connexion$/);
  await otherCtx.close();
});

test('un utilisateur qui ouvre /admin ne voit rien d’administratif ; l’API répond 404', async () => {
  await user.goto('/admin');
  await expect(user).toHaveURL(/\/$/);
  await expect(user.getByRole('heading', { name: 'Administration' })).toHaveCount(0);
  await expect(user.getByText('Invitations')).toHaveCount(0);
  for (const res of [
    await user.request.get('/api/admin/users'),
    await user.request.get('/api/admin/audit'),
    await user.request.post('/api/admin/invitations', { headers: CSRF_HEADERS, data: { role: 'admin' } }),
    await user.request.patch(`/api/admin/users/${(await meOf(user)).user.id}`, { headers: CSRF_HEADERS, data: { role: 'admin' } }),
  ]) {
    expect(res.status()).toBe(404);
  }
  // Le rôle n'a pas changé.
  expect((await meOf(user)).user.role).toBe('user');
});

test('XSS : nom affiché avec balise refusé ; aliment nommé <script> affiché comme du texte', async () => {
  const payload = '<img src=x onerror="window.__xss=1">';
  await user.goto('/profil/compte');
  await expect(user.getByTestId('account-username')).toHaveText(userAccount.username);
  await user.getByTestId('account-display-name').fill(payload);
  await user.getByTestId('account-save').click();
  await expect(user.getByRole('alert')).toContainText(/caractères|invalide/i);
  // Le serveur refuse aussi (si l'interface était contournée).
  const put = await user.request.put('/api/account', { headers: CSRF_HEADERS, data: { display_name: payload } });
  expect(put.status()).toBe(400);
  expect(((await put.json()) as { error: { code: string } }).error.code).toBe('VALIDATION');
  // Nom valide : enregistré.
  await user.getByTestId('account-display-name').fill('Léa Deux');
  await user.getByTestId('account-save').click();
  await expect(user.getByText('Nom affiché enregistré.')).toBeVisible();
  await shot(user, '08-mon-compte');

  const name = '<script>window.__xss=1</script> Biscuit XSS';
  const created = await user.request.post('/api/foods', {
    headers: CSRF_HEADERS,
    data: { name, kcal: 450, protein_g: 6, carbs_g: 70, fat_g: 16 },
  });
  expect(created.status(), await created.text()).toBe(201);
  await user.goto('/journal');
  await user.getByTestId('journal-add-snack').click();
  await user.getByTestId('food-search-input').fill('Biscuit XSS');
  const result = user.getByTestId('food-result').filter({ hasText: 'Biscuit XSS' }).first();
  await expect(result).toBeVisible();
  await expect(result).toContainText('<script>window.__xss=1</script>');
  expect(await user.locator('script:text("__xss")').count()).toBe(0);
  expect(await user.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
});

test('l’administrateur désactive le compte 2 → sa session est rejetée ; journal d’audit', async ({ browserName }) => {
  // Mode sensible expiré : la feuille de réauthentification s'ouvre (passkey sous Chromium).
  expireReauth(adminAccount.username);
  await admin.goto('/admin');
  if (browserName === 'chromium') {
    await expect(admin.getByTestId('reauth-sheet')).toBeVisible();
    await expect(admin.getByTestId('reauth-passkey')).toBeVisible();
    await expect(admin.getByTestId('reauth-password')).toHaveCount(0); // compte sans mot de passe
    await shot(admin, '10b-reauthentification-passkey');
    await confirmIdentity(admin, adminAccount, { passkey: true });
  } else {
    await confirmIdentity(admin, adminAccount, { key: ADMIN_KEY });
  }
  const row = admin.getByTestId('admin-user-item').filter({ hasText: userAccount.username });
  await expect(row).toContainText('Actif');
  await expect(row).toContainText('code à 6 chiffres');
  await row.click();
  await admin.getByTestId('admin-user-disable').click();
  await expect(admin.getByText('Compte désactivé, ses sessions sont fermées.')).toBeVisible();
  await admin.keyboard.press('Escape');
  await expect(row).toContainText('Désactivé');

  const users = (await (await admin.request.get('/api/admin/users')).json()) as AdminUser[];
  expect(users.find((u) => u.username === userAccount.username)?.status).toBe('disabled');

  // L'iPhone de l'utilisateur 2 est déconnecté.
  expect((await user.request.get('/api/auth/me')).status()).toBe(401);
  await user.goto('/journal');
  await expect(user).toHaveURL(/\/connexion$/);
  // Et il ne peut plus se connecter (même message que des identifiants faux).
  const relog = await user.request.post('/api/auth/login', {
    headers: CSRF_HEADERS,
    data: { username: userAccount.username, password: PASSWORD },
  });
  expect(relog.status()).toBe(401);

  // Journal d'audit (administration).
  await admin.getByTestId('admin-tab-audit').click();
  const audit = admin.getByTestId('audit-item');
  await expect(audit.filter({ hasText: 'Compte désactivé' }).first()).toBeVisible();
  await expect(audit.filter({ hasText: 'Invitation acceptée' }).first()).toBeVisible();
  await shot(admin, '13-admin-journal', { fullPage: true });

  // Sécurité de l'administrateur : passkey, sessions, journal.
  await admin.goto('/profil/securite');
  await expect(admin.getByTestId('session-item').first()).toBeVisible();
  if (browserName === 'chromium') await expect(admin.getByTestId('passkey-item')).toContainText('iPhone du chef');
  await shot(admin, '09-securite', { fullPage: true });

  // Réactivation (le compte revient actif : sa 2FA est conservée) puis connexion par l'API.
  await admin.goto('/admin');
  await row.click();
  await admin.getByTestId('admin-user-disable').click();
  await expect(admin.getByText('Compte réactivé.')).toBeVisible();
  const ctx = await newIphoneContext(admin.context().browser()!);
  const me = await apiLogin(ctx.request, userAccount, USER2_KEY);
  expect(me.user.username).toBe(userAccount.username);
  await ctx.close();
});

test('réinitialisation sans retrait de la 2FA : nouveau mot de passe seulement, puis connexion avec le code TOTP', async ({
  browser,
}) => {
  // Deux codes TOTP successifs peuvent être nécessaires (réauthentification de l'admin sous WebKit, puis connexion
  // de l'utilisateur 2, dont le dernier code vient d'être consommé) : jusqu'à ~60 s d'attente de pas TOTP.
  test.setTimeout(120_000);
  // L'admin crée le lien (2FA conservée : case décochée).
  expireReauth(adminAccount.username);
  await admin.goto('/admin');
  await confirmIdentity(admin, adminAccount, authenticator ? { passkey: true } : { key: ADMIN_KEY });
  const row = admin.getByTestId('admin-user-item').filter({ hasText: userAccount.username });
  await row.click();
  await expect(admin.getByTestId('admin-user-reset-remove2fa')).not.toBeChecked();
  await expect(admin.getByTestId('admin-user-reset-hint')).toContainText('nouveau mot de passe');
  await admin.getByTestId('admin-user-reset').click();
  const urlBox = admin.getByTestId('admin-reset-url');
  await expect(urlBox).toBeVisible();
  const url = (await urlBox.textContent())!.trim();
  expect(url).toMatch(/\/reinitialisation#[A-Za-z0-9_-]{43}$/);
  await admin.keyboard.press('Escape');

  // Journal : l'auteur de l'action est affiché (« par <admin> »).
  await admin.getByTestId('admin-tab-audit').click();
  await expect(
    admin.getByTestId('audit-item').filter({ hasText: 'réinitialisation' }).filter({ hasText: `par ${adminAccount.username}` }).first(),
  ).toBeVisible();

  // L'utilisateur 2 (sessions révoquées par la création du lien) ouvre le lien sur un nouvel iPhone.
  const ctx = await newIphoneContext(browser, ctxOptions);
  const page = await ctx.newPage();
  await page.goto(pathOf(url));
  await expect(page.getByRole('heading', { name: 'Nouveau mot de passe' })).toBeVisible();
  await expect(page).toHaveURL(/\/reinitialisation$/);
  await expect(page.getByTestId('inv-choose-passkey')).toHaveCount(0);
  await expect(page.getByText(/double authentification est conservée/)).toBeVisible();
  const newPassword = 'e2e-Nouvelle-Phrase-Secrete-7';
  await page.getByTestId('reset-password').fill(newPassword);
  await shot(page, '14-reinitialisation-mot-de-passe');
  await page.getByTestId('reset-submit').click();
  await expect(page.getByText('Mot de passe modifié, connectez-vous avec votre nouvelle méthode.')).toBeVisible();
  await expect(page).toHaveURL(/\/connexion$/);
  // Aucune session ouverte par le lien.
  expect((await page.request.get('/api/auth/me')).status()).toBe(401);

  // Nouveau mot de passe → code TOTP exigé (2FA existante) → connecté. (Le refus de l'ancien mot de passe est
  // vérifié par les tests serveur : un échec de plus ici entamerait le quota d'échecs par IP des specs suivantes.)
  userAccount.password = newPassword;
  saveAccount(USER2_KEY, userAccount);
  await loginWithPasswordUi(page, userAccount, USER2_KEY);
  await expect(page.getByRole('navigation', { name: 'Navigation principale' })).toBeVisible();
  const me = await meOf(page);
  expect(me).toMatchObject({ needs_2fa_setup: false, user: { username: userAccount.username, totp_enabled: true } });
  // Le lien est à usage unique.
  expect((await page.request.get(`/api/reset/${tokenOf(url)}`)).status()).toBe(404);
  await ctx.close();
});

async function meOf(page: Page): Promise<MeResponse> {
  return (await (await page.request.get('/api/auth/me')).json()) as MeResponse;
}
