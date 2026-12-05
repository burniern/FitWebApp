import { createHmac, randomBytes } from 'node:crypto';
import { expect, request as playwrightRequest, test, type BrowserContext, type Page } from '@playwright/test';
import type { AdminDonation, PlatformSettings, SupportOverview } from '../../shared/types';
import {
  baseUrl,
  cli,
  completeOnboardingApi,
  confirmIdentity,
  createAccountViaApi,
  CSRF_HEADERS,
  loginWithPasswordUi,
  newIphoneContext,
  saveAccount,
  serverState,
  type TestAccount,
} from './helpers';

/**
 * Phase 15 (docs/DONS.md) : reconnaissance des dons, manuelle puis automatique.
 * 1. Le super admin saisit un don TWINT pour un compte ; l'utilisateur voit son statut « Soutien » et la date
 *    d'expiration (3 mois) dans « Mon soutien ».
 * 2. Avec un lien Stripe configuré, le bouton « Carte » demande un lien personnel (référence opaque) ; un webhook
 *    signé (fabriqué ici avec le secret du serveur E2E) rattache le don au compte ; double livraison sans effet.
 * 3. Une référence inconnue donne un don non rattaché, que le super admin rattache à la main.
 * Les réglages de dons sont remis à zéro à la fin (la page Soutenir des autres specs reste « bientôt »).
 */
test.describe.configure({ mode: 'serial' });

const SUPER_KEY = 'superadmin-dons';
const STRIPE_LINK = 'https://buy.stripe.com/test_e2e_dons';

let superCtx: BrowserContext;
let sa: Page;
let superAccount: TestAccount;
let userCtx: BrowserContext;
let user: Page;
let donor: TestAccount;
let initialSettings: PlatformSettings | null = null;

const longDate = (d: Date) => new Intl.DateTimeFormat('fr-CH', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Zurich' }).format(d);
const inMonths = (months: number) => {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() + months);
  return d;
};

async function reauthIfAsked(page: Page): Promise<void> {
  const sheet = page.getByTestId('reauth-sheet');
  if (await sheet.isVisible({ timeout: 1500 }).catch(() => false)) await confirmIdentity(page, superAccount, { key: SUPER_KEY });
}

async function openSuperTab(tab: 'users' | 'donations' | 'settings'): Promise<void> {
  await sa.goto('/superadmin');
  await reauthIfAsked(sa);
  await sa.getByTestId(`sa-tab-${tab}`).click();
}

async function putSettings(patch: Partial<PlatformSettings>): Promise<void> {
  const current = (await (await sa.request.get('/api/superadmin/settings')).json()) as PlatformSettings;
  const res = await sa.request.put('/api/superadmin/settings', { headers: CSRF_HEADERS, data: { ...current, ...patch } });
  expect(res.status(), await res.text()).toBe(200);
}

/** Événement Stripe signé comme le fait Stripe (HMAC-SHA256 de « t.corps brut »), envoyé sans cookie ni en-tête anti-CSRF. */
async function stripeWebhook(event: unknown, opts: { secret?: string } = {}) {
  const raw = JSON.stringify(event);
  const t = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', opts.secret ?? serverState().stripeWebhookSecret).update(`${t}.${raw}`).digest('hex');
  const api = await playwrightRequest.newContext({ baseURL: baseUrl() });
  try {
    const res = await api.post('/api/webhooks/stripe', { data: raw, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': `t=${t},v1=${sig}` } });
    return { status: res.status(), body: await res.text() };
  } finally {
    await api.dispose();
  }
}

function checkoutCompleted(ref: string | null, sessionId: string, amount = 1500) {
  return {
    id: `evt_${randomBytes(8).toString('hex')}`,
    object: 'event',
    type: 'checkout.session.completed',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: sessionId,
        object: 'checkout.session',
        client_reference_id: ref,
        amount_total: amount,
        currency: 'chf',
        payment_status: 'paid',
        payment_intent: `pi_${randomBytes(6).toString('hex')}`,
        customer_details: { email: 'payeur@example.ch', name: 'Payeur E2E' },
      },
    },
  };
}

test.beforeAll(async ({ browser }) => {
  superAccount = await createAccountViaApi({ role: 'admin', prefix: 'sa-dons', displayName: 'Super Dons' });
  expect(cli(['promote', '--role', 'superadmin', superAccount.username])).toContain('superadmin');
  saveAccount(SUPER_KEY, superAccount);
  superCtx = await newIphoneContext(browser);
  sa = await superCtx.newPage();
  await loginWithPasswordUi(sa, superAccount, SUPER_KEY);
  await completeOnboardingApi(sa.request);

  donor = await createAccountViaApi({ prefix: 'donatrice', displayName: 'Donatrice' });
  userCtx = await newIphoneContext(browser);
  user = await userCtx.newPage();
  await loginWithPasswordUi(user, donor);
  await completeOnboardingApi(user.request);
});

test.afterAll(async () => {
  // Remise à zéro des liens de dons (autres specs : page Soutenir « bientôt »).
  if (initialSettings && sa) {
    await reauthIfAsked(sa);
    await sa.request.put('/api/superadmin/settings', { headers: CSRF_HEADERS, data: initialSettings });
  }
  await userCtx?.close();
  await superCtx?.close();
});

test('don manuel TWINT saisi par le super admin → « Mon soutien » : statut et date d’expiration', async () => {
  await openSuperTab('users');
  initialSettings = (await (await sa.request.get('/api/superadmin/settings')).json()) as PlatformSettings;
  await sa.getByTestId('sa-user-search').fill(donor.username);
  await sa.getByTestId('sa-user-search').press('Enter');
  const row = sa.getByTestId('sa-user-item').filter({ hasText: donor.username });
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(sa.getByTestId('sa-user-supporter-status')).toContainText('Aucun statut actif');
  await sa.getByTestId('sa-donation-source').selectOption('twint');
  await sa.getByTestId('sa-donation-amount').fill('25');
  await sa.getByTestId('sa-donation-ref').fill(`TW-${randomBytes(3).toString('hex')}`);
  await sa.getByTestId('sa-donation-record').click();
  await expect(sa.getByText('Don enregistré : statut « Soutien » mis à jour.')).toBeVisible();
  await expect(sa.getByTestId('sa-user-supporter-status')).toContainText('Actif jusqu’au');
  await expect(sa.getByTestId('sa-user-donations')).toContainText('TWINT');
  await sa.keyboard.press('Escape');

  const expected = longDate(inMonths(3));
  await user.goto('/profil');
  await expect(user.getByTestId('my-support-link')).toContainText(`Actif jusqu’au ${expected}`);
  await user.getByTestId('my-support-link').click();
  await expect(user).toHaveURL(/\/profil\/soutien$/);
  await expect(user.getByTestId('my-support-until')).toHaveText(`Statut « Soutien » actif jusqu’au ${expected}`);
  const rows = user.getByTestId('my-support-donation');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('25.00');
  await expect(rows.first()).toContainText('TWINT');
  await expect(rows.first()).toContainText('Reçu');
});

test('Stripe : lien personnel à référence opaque, webhook signé → don rattaché ; double livraison sans effet', async () => {
  await openSuperTab('settings');
  await putSettings({ donation_links: [{ kind: 'stripe', url: STRIPE_LINK, label: 'Carte bancaire' }], hosting_cost_chf: 12 });
  // Page de paiement Stripe simulée (aucun accès réseau réel).
  await user.route('https://buy.stripe.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Stripe</title><p>Paiement simulé</p>' }));
  await user.goto('/soutenir');
  await expect(user.getByTestId('support-costs')).toBeVisible();
  await expect(user.getByTestId('support-costs-hosting')).toContainText('12.00');
  await user.getByTestId('support-donate-stripe').click();
  await user.waitForURL(/^https:\/\/buy\.stripe\.com\//);
  const url = new URL(user.url());
  expect(`${url.origin}${url.pathname}`).toBe(STRIPE_LINK);
  const ref = url.searchParams.get('client_reference_id')!;
  expect(ref).toMatch(/^[A-Za-z0-9_-]{43}$/);

  // Signature invalide : refusée.
  expect((await stripeWebhook(checkoutCompleted(ref, 'cs_test_e2e_faux'), { secret: 'whsec_mauvais_secret_e2e' })).status).toBe(400);
  const sessionId = `cs_test_e2e_${randomBytes(6).toString('hex')}`;
  const event = checkoutCompleted(ref, sessionId);
  const first = await stripeWebhook(event);
  expect(first.status, first.body).toBe(200);
  expect((await stripeWebhook(event)).status).toBe(200); // double livraison

  await user.goto('/profil/soutien');
  const rows = user.getByTestId('my-support-donation');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Carte bancaire' })).toHaveCount(1);
  await expect(rows.filter({ hasText: 'Carte bancaire' })).toContainText('15.00');
  const overview = (await (await user.request.get('/api/support')).json()) as SupportOverview;
  expect(overview.donations.filter((d) => d.source === 'stripe')).toHaveLength(1);
  expect(overview.active).toBe(true);
  // Le statut est prolongé jusqu'à 3 mois après le dernier don (même jour ici).
  await expect(user.getByTestId('my-support-until')).toContainText(longDate(inMonths(3)));
});

test('référence inconnue : don non rattaché, rattaché à la main par le super admin', async () => {
  const sessionId = `cs_test_e2e_${randomBytes(6).toString('hex')}`;
  expect((await stripeWebhook(checkoutCompleted('B'.repeat(43), sessionId, 4200))).status).toBe(200);
  await openSuperTab('donations');
  await expect(sa.getByTestId('sa-donations-unlinked')).toHaveText(/[1-9]/);
  await sa.getByTestId('sa-donations-filter').selectOption('unlinked');
  const item = sa.getByTestId('sa-donation-item').filter({ hasText: sessionId });
  await expect(item).toContainText('Non rattaché');
  await item.getByTestId('sa-donation-link').click();
  await sa.getByTestId('sa-donation-link-search').fill(donor.username);
  await sa.getByTestId('sa-donation-link-search').press('Enter');
  await sa.getByTestId('sa-donation-link-choose').click();
  await expect(sa.getByText(`Don rattaché à ${donor.displayName}.`)).toBeVisible();
  const list = (await (await sa.request.get('/api/superadmin/donations?unlinked=true')).json()) as AdminDonation[];
  expect(list.find((d) => d.external_ref === sessionId)).toBeUndefined();
  const overview = (await (await user.request.get('/api/support')).json()) as SupportOverview;
  expect(overview.donations.map((d) => d.amount_cents)).toContain(4200);
  // Aucune donnée du payeur conservée.
  const all = await (await sa.request.get('/api/superadmin/donations')).text();
  expect(all).not.toContain('payeur@example.ch');
});
