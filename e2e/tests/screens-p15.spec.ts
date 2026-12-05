import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac, randomBytes } from 'node:crypto';
import { devices, expect, request as playwrightRequest, test, type Browser, type BrowserContextOptions, type Page } from '@playwright/test';
import type { AdminUser, PlatformSettings, StripeLinkResponse } from '../../shared/types';
import { apiLogin, baseUrl, cli, completeOnboardingApi, createAccountViaApi, CSRF_HEADERS, serverState, withServerDb, type TestAccount } from './helpers';

/**
 * Captures de la phase 15 (dons) : page Soutenir, « Mon soutien » et onglet Dons du super admin, sur iPhone et PC,
 * thème clair (et grand confort sur iPhone), deviceScaleFactor 2. Exécutée seulement si P15_SCREENS_DIR est défini
 * (hors CI). Les réglages de dons sont remis à leur état initial à la fin.
 */
const DIR = process.env.P15_SCREENS_DIR ?? null;
test.skip(!DIR, 'Captures uniquement avec P15_SCREENS_DIR.');
test.setTimeout(300_000);

const IPHONE: BrowserContextOptions = { ...devices['iPhone 14'], deviceScaleFactor: 2 };
const PC: BrowserContextOptions = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };

async function snap(page: Page, name: string, fullPage = false): Promise<void> {
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('L’application est prête à fonctionner hors ligne.')).toBeHidden({ timeout: 10_000 });
  await page.waitForTimeout(600);
  if (!fullPage) {
    await page.screenshot({ path: join(DIR!, `${name}.png`) });
    return;
  }
  const viewport = page.viewportSize()!;
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, height) });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(DIR!, `${name}.png`) });
  await page.setViewportSize(viewport);
}

async function ok(res: { status(): number; text(): Promise<string> }, max = 299): Promise<void> {
  expect(res.status(), await res.text()).toBeLessThanOrEqual(max);
}

/** Contexte connecté avec un cookie de session existant (une seule connexion TOTP par compte). */
async function open(browser: Browser, device: BrowserContextOptions, cookie: string, prefs: { comfort: boolean }): Promise<Page> {
  const ctx = await browser.newContext({ ...device, baseURL: baseUrl(), colorScheme: 'light', locale: 'fr-CH', timezoneId: 'Europe/Zurich' });
  await ctx.addCookies([{ name: 'fw_session', value: cookie, url: baseUrl(), httpOnly: true, sameSite: 'Lax' }]);
  await ctx.route('https://buy.stripe.com/**', (route) => route.abort());
  const page = await ctx.newPage();
  await ok(await page.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { theme: 'light', comfort: prefs.comfort, locale: 'fr', region: 'CH' } }));
  return page;
}

async function loginCookie(browser: Browser, account: TestAccount): Promise<string> {
  const ctx = await browser.newContext({ baseURL: baseUrl() });
  await apiLogin(ctx.request, account);
  await completeOnboardingApi(ctx.request);
  const cookie = (await ctx.cookies(baseUrl())).find((c) => c.name === 'fw_session')!.value;
  await ctx.close();
  return cookie;
}

async function signedWebhook(event: unknown): Promise<void> {
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', serverState().stripeWebhookSecret).update(`${t}.${raw}`).digest('hex');
  const api = await playwrightRequest.newContext({ baseURL: baseUrl() });
  await ok(await api.post('/api/webhooks/stripe', { data: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${t},v1=${sig}` } }));
  await api.dispose();
}

const session = (ref: string | null, amount: number) => ({
  id: `evt_${randomBytes(8).toString('hex')}`,
  type: 'checkout.session.completed',
  created: Math.floor(Date.now() / 1000),
  data: { object: { id: `cs_test_${randomBytes(8).toString('hex')}`, client_reference_id: ref, amount_total: amount, currency: 'chf', payment_status: 'paid', payment_intent: null } },
});

test('captures phase 15 : Soutenir, Mon soutien, dons du super admin (iPhone et PC)', async ({ browser }) => {
  mkdirSync(DIR!, { recursive: true });
  const superAccount = await createAccountViaApi({ role: 'admin', prefix: 'sa-p15', displayName: 'Super Admin' });
  cli(['promote', '--role', 'superadmin', superAccount.username]);
  const donor = await createAccountViaApi({ prefix: 'lea-p15', displayName: 'Léa Martin' });
  const saCookie = await loginCookie(browser, superAccount);
  const userCookie = await loginCookie(browser, donor);

  const saPhone = await open(browser, IPHONE, saCookie, { comfort: false });
  const initial = (await (await saPhone.request.get('/api/superadmin/settings')).json()) as PlatformSettings;
  try {
    await ok(
      await saPhone.request.put('/api/superadmin/settings', {
        headers: CSRF_HEADERS,
        data: {
          ...initial,
          hosting_cost_chf: 18,
          donation_links: [
            { kind: 'twint', url: 'https://donate.twint.example/fitwebapp', label: 'TWINT' },
            { kind: 'stripe', url: 'https://buy.stripe.com/test_p15', label: 'Carte bancaire' },
            { kind: 'paypal', url: 'https://www.paypal.example/donate/fitwebapp', label: 'PayPal' },
          ],
        },
      }),
    );
    // Données : coût IA du mois, deux dons manuels, un don Stripe rattaché, un don non rattaché.
    withServerDb((db) =>
      db
        .prepare("INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (NULL, 'photo', 'claude-haiku-5-5', 9000000, 4000000, ?)")
        .run(new Date().toISOString()),
    );
    const found = (await (await saPhone.request.get(`/api/superadmin/users?q=${donor.username}`)).json()) as AdminUser[];
    const id = found[0]!.id;
    const prev = new Date(Date.now() - 40 * 86400_000).toISOString().slice(0, 10);
    await ok(await saPhone.request.post(`/api/superadmin/users/${id}/donations`, { headers: CSRF_HEADERS, data: { source: 'paypal', amount_cents: 1500, currency: 'EUR', donated_on: prev } }));
    await ok(await saPhone.request.post(`/api/superadmin/users/${id}/donations`, { headers: CSRF_HEADERS, data: { source: 'twint', amount_cents: 3000, currency: 'CHF', external_ref: `TW-${randomBytes(3).toString('hex')}` } }));
    const userPhone = await open(browser, IPHONE, userCookie, { comfort: false });
    const link = (await (await userPhone.request.post('/api/support/stripe-link', { headers: CSRF_HEADERS, data: {} })).json()) as StripeLinkResponse;
    await signedWebhook(session(new URL(link.url).searchParams.get('client_reference_id'), 2000));
    await signedWebhook(session(null, 5000));

    // Utilisateur, iPhone (clair).
    await userPhone.goto('/soutenir');
    await expect(userPhone.getByTestId('support-costs')).toBeVisible();
    await snap(userPhone, 'p15-soutenir-iphone');
    await snap(userPhone, 'p15-soutenir-iphone-complet', true);
    await userPhone.goto('/profil/soutien');
    await expect(userPhone.getByTestId('my-support-donation').first()).toBeVisible();
    await snap(userPhone, 'p15-mon-soutien-iphone');
    await userPhone.goto('/profil');
    await snap(userPhone, 'p15-profil-iphone');
    // Grand confort.
    await ok(await userPhone.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { comfort: true } }));
    await userPhone.goto('/profil/soutien');
    await expect(userPhone.getByTestId('my-support-donation').first()).toBeVisible();
    await snap(userPhone, 'p15-mon-soutien-iphone-confort');
    await userPhone.goto('/soutenir');
    await expect(userPhone.getByTestId('support-costs')).toBeVisible();
    await snap(userPhone, 'p15-soutenir-iphone-confort', true);
    await ok(await userPhone.request.put('/api/account/preferences', { headers: CSRF_HEADERS, data: { comfort: false } }));

    // Utilisateur, PC.
    const userPc = await open(browser, PC, userCookie, { comfort: false });
    await userPc.goto('/soutenir');
    await expect(userPc.getByTestId('support-twint-qr')).toBeVisible();
    await snap(userPc, 'p15-soutenir-pc');
    await userPc.goto('/profil/soutien');
    await expect(userPc.getByTestId('my-support-donation').first()).toBeVisible();
    await snap(userPc, 'p15-mon-soutien-pc');

    // Super admin : onglet Dons et fiche du compte (iPhone, PC).
    await saPhone.goto('/superadmin');
    await saPhone.getByTestId('sa-tab-donations').click();
    await expect(saPhone.getByTestId('sa-donation-item').first()).toBeVisible();
    await snap(saPhone, 'p15-superadmin-dons-iphone');
    await snap(saPhone, 'p15-superadmin-dons-iphone-complet', true);
    await saPhone.getByTestId('sa-tab-users').click();
    await saPhone.getByTestId('sa-user-search').fill(donor.username);
    await saPhone.getByTestId('sa-user-search').press('Enter');
    await saPhone.getByTestId('sa-user-item').filter({ hasText: donor.username }).click();
    await expect(saPhone.getByTestId('sa-donation-form')).toBeVisible();
    await snap(saPhone, 'p15-superadmin-fiche-don-iphone');
    const saPc = await open(browser, PC, saCookie, { comfort: false });
    await saPc.goto('/superadmin');
    await saPc.getByTestId('sa-tab-donations').click();
    await expect(saPc.getByTestId('sa-donation-item').first()).toBeVisible();
    await snap(saPc, 'p15-superadmin-dons-pc');
    await saPc.getByTestId('sa-tab-settings').click();
    await saPc.getByTestId('sa-supporter-months').scrollIntoViewIfNeeded();
    await snap(saPc, 'p15-superadmin-reglages-pc');
  } finally {
    await saPhone.request.put('/api/superadmin/settings', { headers: CSRF_HEADERS, data: initial });
  }
});
