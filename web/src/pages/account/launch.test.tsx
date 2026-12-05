/** Phase 10 (lancement public) : inscription, e-mail, consentement, légal, soutien, super admin. fetch simulé. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminDonation, AdminUser, InviteCodeInfo, MeResponse, PlatformSettings, PlatformStats, PublicConfig, SignupRequest, SupportOverview } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';
import { fakeWebAuthn, meFixture, UNAUTH, userFixture } from '../../test/accountFixtures';
import { setWebAuthnDriver } from '../../lib/passkey';
import { memoryKV, workoutStore } from '../../lib/workoutStore';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const CODES = ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF', 'GGGG-HHHH', 'JJJJ-KKKK', 'LLLL-MMMM', 'NNNN-PPPP', 'QQQQ-RRRR', 'SSSS-TTTT', 'UUUU-VVVV'];

function config(over: Partial<PublicConfig> = {}): PublicConfig {
  return {
    signup_mode: 'open',
    turnstile_site_key: null,
    min_age: 18,
    legal_version: '2026-12',
    donation_links: [],
    ai_enabled: true,
    emails_enabled: true,
    ...over,
  } as PublicConfig;
}

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const calls = (fetchMock: ReturnType<typeof mockApi>, key: string) =>
  fetchMock.mock.calls.filter(([url, init]) => `${(init as RequestInit | undefined)?.method ?? 'GET'} ${String(url)}` === key);

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  await workoutStore.reset(memoryKV());
});

afterEach(async () => {
  vi.unstubAllGlobals();
  setWebAuthnDriver(null);
  await workoutStore.reset();
});

describe('Connexion : liens', () => {
  it('inscription ouverte : « Créer un compte », « Mot de passe oublié ? », pages légales', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
    });
    renderAt('/connexion');
    expect(await screen.findByLabelText('E-mail ou nom d’utilisateur')).toBeInTheDocument();
    const signup = await screen.findByTestId('signup-link');
    expect(signup).toHaveTextContent('Créer un compte');
    expect(signup).toHaveAttribute('href', '/inscription');
    expect(screen.getByTestId('forgot-link')).toHaveAttribute('href', '/mot-de-passe-oublie');
    expect(screen.getByTestId('legal-link-confidentialite')).toHaveAttribute('href', '/legal/confidentialite');
  });

  it('sur invitation et sans e-mails : « J’ai un code d’invitation », pas de « Mot de passe oublié »', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config({ signup_mode: 'invite_only', emails_enabled: false } as Partial<PublicConfig>) }),
    });
    renderAt('/connexion');
    const signup = await screen.findByTestId('signup-link');
    expect(signup).toHaveTextContent('J’ai un code d’invitation');
    expect(signup).toHaveAttribute('href', '/inscription?invitation=1');
    expect(screen.queryByTestId('forgot-link')).not.toBeInTheDocument();
    expect(screen.getByTestId('forgot-contact-admin')).toHaveTextContent('En cas d’oubli, contactez l’administrateur.');
  });
});

describe('Inscription', () => {
  function signupApi(cfg: Partial<PublicConfig> = {}, onSignup?: (b: SignupRequest) => { status: number; body?: unknown }) {
    const state: { me: MeResponse | null; body: SignupRequest | null } = { me: null, body: null };
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (state.me ? { status: 200, body: state.me } : { status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config(cfg) }),
      'POST /api/auth/signup': (init) => {
        const b = bodyOf<SignupRequest>(init);
        state.body = b;
        const custom = onSignup?.(b);
        if (custom) return custom;
        state.me = meFixture({
          onboarded: false,
          needs_2fa_setup: !b.password,
          needs_email_verification: true,
          user: { email: b.email, email_verified: false, has_password: Boolean(b.password), passkey_count: 0, totp_enabled: false, recovery_codes_left: 0 },
        });
        return { status: 201, body: state.me };
      },
      'POST /api/auth/email/resend': () => ({ status: 204 }),
    });
    return { state, fetchMock };
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, opts: { birthYear?: string; consents?: boolean } = {}) {
    await user.type(await screen.findByTestId('signup-email'), 'lea@example.ch');
    await user.type(screen.getByTestId('signup-username'), 'lea');
    await user.type(screen.getByTestId('signup-display-name'), 'Léa');
    await user.type(screen.getByTestId('signup-birth-year'), opts.birthYear ?? '1990');
    if (opts.consents !== false) {
      await user.click(screen.getByTestId('signup-terms'));
      await user.click(screen.getByTestId('signup-health-consent'));
    }
  }

  it('mot de passe : compte créé puis écran « Vérifiez votre e-mail » (renvoi possible), l’app reste accessible', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    const { state, fetchMock } = signupApi();
    const user = userEvent.setup();
    renderAt('/inscription');
    await fill(user);
    expect(screen.getByTestId('signup-choose-password')).toHaveAttribute('aria-checked', 'true');
    await user.type(screen.getByTestId('signup-password'), 'une phrase de passe solide');
    await user.click(screen.getByTestId('signup-submit'));
    await waitFor(() => expect(window.location.pathname).toBe('/inscription/e-mail'));
    expect(state.body).toEqual({
      email: 'lea@example.ch',
      username: 'lea',
      display_name: 'Léa',
      birth_year: 1990,
      accept_terms: true,
      consent_health_data: true,
      locale: 'fr-CH',
      timezone: expect.any(String),
      theme: 'auto',
      comfort: false,
      password: 'une phrase de passe solide',
    });
    expect(await screen.findByTestId('check-email')).toHaveTextContent('lea@example.ch');
    await user.click(screen.getByTestId('verify-resend'));
    await waitFor(() => expect(calls(fetchMock, 'POST /api/auth/email/resend')).toHaveLength(1));
    expect(screen.getByTestId('verify-continue')).toBeInTheDocument();
  });

  it('passkey (recommandé) : création de la passkey puis « Vérifiez votre e-mail »', async () => {
    const webauthn = fakeWebAuthn();
    const { state } = signupApi();
    mockApi({
      'GET /api/auth/me': () => (state.me ? { status: 200, body: state.me } : { status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
      'POST /api/auth/signup': (init) => {
        state.body = bodyOf<SignupRequest>(init);
        state.me = meFixture({
          onboarded: false,
          needs_2fa_setup: true,
          needs_email_verification: true,
          user: { email: 'lea@example.ch', email_verified: false, has_password: false, passkey_count: 0, totp_enabled: false, recovery_codes_left: 0 },
        });
        return { status: 201, body: state.me };
      },
      'POST /api/account/passkeys/options': () => ({ status: 200, body: { options: { challenge: 'r' }, flow: 'reg-1' } }),
      'POST /api/account/passkeys/verify': () => {
        state.me = meFixture({
          onboarded: false,
          needs_email_verification: true,
          user: { email: 'lea@example.ch', email_verified: false, has_password: false, passkey_count: 1, totp_enabled: false, recovery_codes_left: 10 },
        });
        return { status: 200, body: { passkey: { id: 'p1', name: 'iPhone' }, recovery_codes: CODES } };
      },
    });
    const user = userEvent.setup();
    renderAt('/inscription');
    await fill(user);
    expect(screen.getByTestId('signup-choose-passkey')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('signup-password')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('signup-submit'));
    await waitFor(() => expect(window.location.pathname).toBe('/securite/configurer'));
    expect(state.body?.password).toBeUndefined();
    await user.click(await screen.findByTestId('setup-passkey'));
    expect(webauthn.register).toHaveBeenCalled();
    await user.click(await screen.findByTestId('recovery-ack'));
    await user.click(screen.getByTestId('recovery-continue'));
    await waitFor(() => expect(window.location.pathname).toBe('/inscription/e-mail'));
    expect(await screen.findByTestId('check-email')).toBeInTheDocument();
  });

  it('refuse les moins de 18 ans et exige les deux consentements (aucun envoi)', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    const { fetchMock } = signupApi();
    const user = userEvent.setup();
    renderAt('/inscription');
    await fill(user, { birthYear: String(new Date().getFullYear() - 16), consents: false });
    await user.type(screen.getByTestId('signup-password'), 'une phrase de passe solide');
    await user.click(screen.getByTestId('signup-submit'));
    expect(await screen.findByText(/réservée aux personnes de 18 ans et plus/)).toBeInTheDocument();
    expect(screen.getByText(/Acceptez les conditions d’utilisation/)).toBeInTheDocument();
    expect(screen.getByText(/Votre accord est nécessaire/)).toBeInTheDocument();
    expect(calls(fetchMock, 'POST /api/auth/signup')).toHaveLength(0);
    // Liens vers les documents légaux depuis les cases.
    expect(screen.getByRole('link', { name: 'conditions d’utilisation' })).toHaveAttribute('href', '/legal/conditions');
  });

  it('sur invitation : code obligatoire, pré-rempli depuis le lien', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    const { state, fetchMock } = signupApi({ signup_mode: 'invite_only' });
    const user = userEvent.setup();
    renderAt('/inscription');
    await fill(user);
    await user.type(screen.getByTestId('signup-password'), 'une phrase de passe solide');
    await user.click(screen.getByTestId('signup-submit'));
    expect(await screen.findByText('Saisissez votre code d’invitation.')).toBeInTheDocument();
    expect(calls(fetchMock, 'POST /api/auth/signup')).toHaveLength(0);
    await user.type(screen.getByTestId('signup-invite-code'), 'ab12 cd34');
    await user.click(screen.getByTestId('signup-submit'));
    await waitFor(() => expect(state.body?.invite_code).toBe('AB12CD34'));
  });

  it('code dans l’URL : champ affiché et pré-rempli', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    signupApi();
    renderAt('/inscription?code=xyz-42');
    expect(await screen.findByTestId('signup-invite-code')).toHaveValue('XYZ-42');
  });

  it('erreur générique du serveur affichée telle quelle', async () => {
    fakeWebAuthn({ supported: vi.fn(() => false) });
    signupApi({}, () => ({
      status: 409,
      body: { error: { code: 'CONFLICT', message: 'Inscription impossible avec ces informations.' } },
    }));
    const user = userEvent.setup();
    renderAt('/inscription');
    await fill(user);
    await user.type(screen.getByTestId('signup-password'), 'une phrase de passe solide');
    await user.click(screen.getByTestId('signup-submit'));
    expect(await screen.findByTestId('signup-error')).toHaveTextContent('Inscription impossible avec ces informations.');
    expect(window.location.pathname).toBe('/inscription');
  });

  it('bandeau discret tant que l’adresse n’est pas vérifiée', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ needs_email_verification: true, user: { email_verified: false } }) }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
      'POST /api/auth/email/resend': () => ({ status: 204 }),
    });
    renderAt('/profil');
    const banner = await screen.findByTestId('verify-banner');
    await userEvent.click(within(banner).getByTestId('verify-resend'));
    await waitFor(() => expect(calls(fetchMock, 'POST /api/auth/email/resend')).toHaveLength(1));
  });
});

describe('Liens reçus par e-mail', () => {
  it('vérification : jeton lu dans le fragment puis retiré, adresse vérifiée', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'POST /api/auth/email/verify': (init) => {
        expect(bodyOf(init)).toEqual({ token: 'v-tok' });
        return { status: 200, body: { status: 'email_verified' } };
      },
    });
    renderAt('/verifier-email#v-tok');
    expect(await screen.findByTestId('verify-ok')).toHaveTextContent('Adresse e-mail vérifiée');
    expect(window.location.hash).toBe('');
    expect(calls(fetchMock, 'POST /api/auth/email/verify')).toHaveLength(1);
  });

  it('vérification : lien expiré → message clair', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'POST /api/auth/email/verify': () => ({ status: 400, body: { error: { code: 'VALIDATION', message: 'Lien invalide.' } } }),
    });
    renderAt('/verifier-email#old');
    expect(await screen.findByTestId('verify-error')).toHaveTextContent('a expiré ou a déjà été utilisé');
  });

  it('mot de passe oublié : même message quelle que soit l’adresse', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
      'POST /api/auth/password/forgot': (init) => {
        expect(bodyOf(init)).toEqual({ email: 'inconnu@example.ch' });
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderAt('/mot-de-passe-oublie');
    await user.type(await screen.findByTestId('forgot-email'), 'inconnu@example.ch');
    await user.click(screen.getByTestId('forgot-submit'));
    expect(await screen.findByTestId('forgot-done')).toHaveTextContent('Si un compte correspond à cette adresse');
    expect(calls(fetchMock, 'POST /api/auth/password/forgot')).toHaveLength(1);
  });

  it('mot de passe oublié sans e-mails configurés : contacter l’administrateur', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/public/config': () => ({ status: 200, body: config({ emails_enabled: false } as Partial<PublicConfig>) }),
    });
    renderAt('/mot-de-passe-oublie');
    expect(await screen.findByTestId('forgot-disabled')).toHaveTextContent('contactez l’administrateur');
    expect(screen.queryByTestId('forgot-email')).not.toBeInTheDocument();
  });

  it('nouveau mot de passe par lien → « Connectez-vous »', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'POST /api/auth/password/reset': (init) => {
        expect(bodyOf(init)).toEqual({ token: 'r-tok', password: 'nouvelle phrase secrète' });
        return { status: 200, body: { status: 'password_reset' } };
      },
    });
    const user = userEvent.setup();
    renderAt('/reinitialiser#r-tok');
    await user.type(await screen.findByTestId('reset-password'), 'nouvelle phrase secrète');
    expect(window.location.hash).toBe('');
    await user.click(screen.getByTestId('reset-submit'));
    expect(await screen.findByTestId('reset-done')).toHaveTextContent('Connectez-vous');
  });
});

describe('Consentement et pages légales', () => {
  it('écran bloquant : cases obligatoires puis acceptation', async () => {
    let me = meFixture({ needs_consent: true });
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: me }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
      'POST /api/account/consent': (init) => {
        expect(bodyOf(init)).toEqual({ legal_version: '2026-12', consent_health_data: true });
        me = meFixture();
        return { status: 200, body: me };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil');
    expect(await screen.findByTestId('consent-gate')).toBeInTheDocument();
    expect(screen.queryByTestId('nav-journal')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('consent-submit'));
    expect(calls(fetchMock, 'POST /api/account/consent')).toHaveLength(0);
    await user.click(screen.getByTestId('consent-terms'));
    await user.click(screen.getByTestId('consent-health'));
    await user.click(screen.getByTestId('consent-submit'));
    await waitFor(() => expect(screen.queryByTestId('consent-gate')).not.toBeInTheDocument());
    expect(await screen.findByTestId('support-link')).toBeInTheDocument();
  });

  it('l’assistant 2FA passe avant le consentement (codes de secours affichés une seule fois)', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ needs_consent: true }) }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
    });
    renderAt('/securite/configurer');
    await waitFor(() => expect(window.location.pathname).toBe('/securite/configurer'));
    expect(screen.queryByTestId('consent-gate')).not.toBeInTheDocument();
  });

  it.each(['conditions', 'confidentialite', 'mentions', 'avertissement-medical'])('page légale %s accessible sans connexion', async (page) => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }) });
    renderAt(`/legal/${page}`);
    expect(await screen.findByTestId(`legal-${page}`)).toBeInTheDocument();
    expect(screen.getByTestId('legal-draft')).toHaveTextContent('Modèle à faire valider par un juriste');
    expect(window.location.pathname).toBe(`/legal/${page}`);
  });

  it('la politique de confidentialité cite les sous-traitants et les droits', async () => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }) });
    renderAt('/legal/confidentialite');
    const page = await screen.findByTestId('legal-confidentialite');
    for (const t of ['Anthropic', 'Resend', 'Cloudflare', 'consentement exprès', 'Vos droits']) expect(page).toHaveTextContent(t);
  });
});

describe('Soutenir l’app', () => {
  it('boutons de dons externes sûrs, mention du remerciement discrétionnaire, statut', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { supporter_until: '2099-03-01T00:00:00Z' } }) }),
      'GET /api/public/config': () => ({
        status: 200,
        body: config({
          donation_links: [
            { kind: 'twint', label: 'TWINT', url: 'https://pay.example/twint' },
            { kind: 'paypal', label: 'PayPal', url: 'https://paypal.example/x' },
            { kind: 'stripe', label: 'Carte', url: 'javascript:alert(1)' },
          ],
        }),
      }),
    });
    renderAt('/soutenir');
    const twint = await screen.findByTestId('support-donate-twint');
    expect(twint).toHaveAttribute('href', 'https://pay.example/twint');
    expect(twint).toHaveAttribute('rel', 'noopener noreferrer');
    expect(twint).toHaveAttribute('target', '_blank');
    expect(screen.getByTestId('support-donate-paypal')).toBeInTheDocument();
    expect(screen.queryByTestId('support-donate-stripe')).not.toBeInTheDocument();
    expect(screen.getByText('Gratuit pour tous, sans publicité, grâce aux dons.')).toBeInTheDocument();
    expect(screen.getByTestId('support-thanks-note')).toHaveTextContent('sans garantie');
    expect(screen.getByTestId('support-status')).toHaveTextContent('Soutien jusqu’au 1 mars 2099');
  });

  it('sans liens : « Les dons seront bientôt possibles »', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture() }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
    });
    renderAt('/soutenir');
    expect(await screen.findByText(/Les dons seront bientôt possibles/)).toBeInTheDocument();
  });

  const overview = (over: Partial<SupportOverview> = {}): SupportOverview => ({
    supporter_until: null,
    active: false,
    supporter_months: 3,
    donations: [],
    costs: { month: '2026-12', ai_chf: 8.4, hosting_chf: 12, total_chf: 20.4, covered_chf: 10.2 },
    stripe_auto: true,
    ...over,
  });

  it('Stripe automatique : lien personnel demandé au serveur ; TWINT avec QR code ; mention du nom ; transparence des coûts', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { username: 'lea' } }) }),
      'GET /api/public/config': () => ({
        status: 200,
        body: config({
          donations_auto: true,
          donation_links: [
            { kind: 'stripe', label: 'Carte', url: 'https://buy.stripe.com/test_x' },
            { kind: 'twint', label: 'TWINT', url: 'https://pay.example/twint' },
          ],
        }),
      }),
      'GET /api/support': () => ({ status: 200, body: overview() }),
      'POST /api/support/stripe-link': () => ({ status: 200, body: { url: 'https://buy.stripe.com/test_x?client_reference_id=abc', expires_at: '2099-01-01T00:00:00Z' } }),
    });
    const user = userEvent.setup();
    renderAt('/soutenir');
    const stripe = await screen.findByTestId('support-donate-stripe');
    expect(stripe.tagName).toBe('BUTTON');
    expect(screen.getByTestId('support-twint-qr')).toBeInTheDocument();
    expect(screen.getByTestId('support-mention')).toHaveTextContent('@lea');
    const costs = await screen.findByTestId('support-costs');
    expect(within(costs).getByTestId('support-costs-total')).toHaveTextContent('20.40');
    expect(within(costs).getByTestId('support-costs-covered')).toHaveTextContent('10.20');
    expect(within(costs).getByRole('meter')).toHaveAttribute('aria-valuenow', '50');
    await user.click(stripe);
    await waitFor(() => expect(calls(fetchMock, 'POST /api/support/stripe-link')).toHaveLength(1));
    expect(bodyOf(calls(fetchMock, 'POST /api/support/stripe-link')[0]![1] as RequestInit)).toEqual({});
  });

  it('Mon soutien : statut, date d’expiration, historique (montant inconnu pour un statut repris)', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { supporter_until: '2099-03-01T12:00:00Z' } }) }),
      'GET /api/support': () => ({
        status: 200,
        body: overview({
          supporter_until: '2099-03-01T12:00:00Z',
          active: true,
          donations: [
            { id: 2, source: 'twint', amount_cents: 2500, currency: 'CHF', donated_at: '2098-12-01T12:00:00Z', status: 'completed', supporter_until: '2099-03-01T12:00:00Z' },
            { id: 1, source: 'manual', amount_cents: null, currency: 'CHF', donated_at: '2098-06-01T12:00:00Z', status: 'cancelled', supporter_until: null },
          ],
        }),
      }),
    });
    renderAt('/profil/soutien');
    expect(await screen.findByTestId('my-support-until')).toHaveTextContent('Statut « Soutien » actif jusqu’au 1 mars 2099');
    const rows = await screen.findAllByTestId('my-support-donation');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent('25.00');
    expect(rows[0]).toHaveTextContent('TWINT');
    expect(rows[0]).toHaveTextContent('Reçu');
    expect(rows[1]).toHaveTextContent('Statut attribué à la main');
    expect(rows[1]).toHaveTextContent('Annulé');
    expect(screen.getByTestId('my-support-donate')).toHaveAttribute('href', '/soutenir');
  });

  it('profil : rappel discret avant expiration (donation_prompts), fermable ; absent si la préférence est coupée', async () => {
    const soon = new Date(Date.now() + 5 * 24 * 3600_000).toISOString();
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { supporter_until: soon } }) }) });
    const user = userEvent.setup();
    const view = renderAt('/profil');
    expect(await screen.findByTestId('supporter-reminder')).toBeInTheDocument();
    expect(screen.getByTestId('my-support-link')).toHaveTextContent('Mon soutien');
    expect(screen.getByTestId('supporter-reminder-action')).toHaveAttribute('href', '/soutenir');
    await user.click(screen.getByTestId('supporter-reminder-close'));
    expect(screen.queryByTestId('supporter-reminder')).not.toBeInTheDocument();
    expect(screen.getByTestId('supporter-thanks')).toBeInTheDocument();
    view.unmount();
    localStorage.clear();
    const off = meFixture({ user: { supporter_until: soon } });
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: { ...off, preferences: { ...off.preferences, donation_prompts: false } } }) });
    renderAt('/profil');
    expect(await screen.findByTestId('supporter-thanks')).toBeInTheDocument();
    expect(screen.queryByTestId('supporter-reminder')).not.toBeInTheDocument();
  });

  it('profil : lien « Soutenir », carte de remerciement fermable', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { supporter_until: '2099-03-01T00:00:00Z' } }) }),
    });
    const user = userEvent.setup();
    renderAt('/profil');
    expect(await screen.findByTestId('support-link')).toHaveAttribute('href', '/soutenir');
    expect(screen.queryByTestId('superadmin-link')).not.toBeInTheDocument();
    await user.click(await screen.findByTestId('supporter-thanks-close'));
    expect(screen.queryByTestId('supporter-thanks')).not.toBeInTheDocument();
    expect(localStorage.getItem('fw-supporter-thanks-dismissed')).toBe('2099-03-01T00:00:00Z');
  });
});

describe('Compte : e-mail', () => {
  it('affiche l’adresse non vérifiée et change d’adresse', async () => {
    let put: unknown = null;
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { email: 'lea@example.ch', email_verified: false } }) }),
      'GET /api/public/config': () => ({ status: 200, body: config() }),
      'PUT /api/account/email': (init) => {
        put = bodyOf(init);
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderAt('/profil/compte');
    expect(await screen.findByTestId('account-email')).toHaveTextContent('lea@example.ch');
    expect(screen.getByTestId('account-email-status')).toHaveTextContent('Non vérifiée');
    expect(await screen.findByTestId('account-email-resend')).toBeInTheDocument();
    await user.click(screen.getByTestId('account-email-change'));
    await user.type(await screen.findByTestId('email-change-input'), 'lea@nouveau.ch');
    await user.click(screen.getByTestId('email-change-submit'));
    await waitFor(() => expect(put).toEqual({ email: 'lea@nouveau.ch' }));
  });

  it('compte sans e-mail : « Ajouter une adresse e-mail »', async () => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { email: null, email_verified: false } }) }) });
    renderAt('/profil/compte');
    expect(await screen.findByTestId('account-email-change')).toHaveTextContent('Ajouter une adresse e-mail');
  });
});

describe('Super admin', () => {
  const SUPER = meFixture({ user: { role: 'superadmin' } });
  const STATS: PlatformStats = {
    users_total: 42,
    users_active_7d: 12,
    users_active_30d: 30,
    signups_by_day: [
      { date: '2026-11-30', count: 1 },
      { date: '2026-12-01', count: 3 },
    ],
    supporters_active: 5,
    ai_cost_month_chf: 12.5,
    ai_calls_month: { photo: 300, program: 10 },
    ai_budget_chf: 30,
    db_size_mb: 18.4,
    emails_sent_month: 77,
  };
  const SETTINGS: PlatformSettings = {
    signup_mode: 'open',
    ai_enabled: true,
    ai_free_enabled: true,
    ai_monthly_budget_chf: 30,
    quotas: {
      free: { photo: { limit: 3, period: 'week' }, program: { limit: 1, period: 'month' } },
      supporter: { photo: { limit: 10, period: 'day' }, program: { limit: 4, period: 'month' } },
    },
    donation_links: [],
    supporter_months: 3,
    hosting_cost_chf: 0,
  };
  const USER: AdminUser = {
    ...userFixture({ id: 9, username: 'marc', display_name: 'Marc', email: 'marc@example.ch' }),
    status: 'active',
    last_login_at: null,
    ai_daily_limit: null,
    ai_used_today: 0,
    access_email: null,
  };

  function superApi(extra: Record<string, Handler> = {}) {
    return mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: SUPER }),
      'GET /api/superadmin/stats': () => ({ status: 200, body: STATS }),
      'GET /api/superadmin/health': () => ({
        status: 200,
        body: { emails: { ok: false, message: 'Clé Resend absente' }, ai: { ok: true, message: 'Clé configurée' } },
      }),
      'GET /api/superadmin/settings': () => ({ status: 200, body: SETTINGS }),
      'GET /api/superadmin/users': () => ({ status: 200, body: [USER] }),
      ...extra,
    });
  }

  it('lien depuis le profil (rôle superadmin uniquement)', async () => {
    superApi();
    renderAt('/profil');
    expect(await screen.findByTestId('superadmin-link')).toHaveAttribute('href', '/superadmin');
    expect(screen.getByTestId('admin-link')).toBeInTheDocument();
  });

  it('refuse un non-superadmin', async () => {
    mockApi({ 'GET /api/auth/me': () => ({ status: 200, body: meFixture({ user: { role: 'admin' } }) }) });
    renderAt('/superadmin');
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('tableau de bord : statistiques agrégées, jauge du budget, configuration', async () => {
    superApi();
    renderAt('/superadmin');
    expect(await screen.findByTestId('sa-stat-users')).toHaveTextContent('42');
    expect(screen.getByTestId('sa-stat-supporters')).toHaveTextContent('5');
    expect(screen.getByTestId('sa-ai-cost')).toHaveTextContent('12.50');
    expect(screen.getByRole('meter', { name: 'Budget IA consommé' })).toHaveAttribute('aria-valuenow', '42');
    expect(screen.getByTestId('sa-signups-chart')).toHaveAttribute('aria-label', '4 inscriptions sur les 30 derniers jours');
    const emails = await screen.findByTestId('sa-health-emails');
    expect(emails).toHaveTextContent('À configurer');
    expect(screen.getByTestId('sa-health-ai')).toHaveTextContent('Actif');
  });

  it('réglages : mode d’inscription, coupure IA, budget', async () => {
    let put: PlatformSettings | null = null;
    superApi({
      'PUT /api/superadmin/settings': (init) => {
        put = bodyOf<PlatformSettings>(init);
        return { status: 200, body: put };
      },
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    await user.click(await screen.findByTestId('sa-tab-settings'));
    await user.selectOptions(await screen.findByTestId('sa-signup-mode'), 'invite_only');
    await user.click(screen.getByTestId('sa-ai-enabled'));
    const budget = screen.getByTestId('sa-budget');
    await user.clear(budget);
    await user.type(budget, '45');
    await user.click(screen.getByTestId('sa-settings-save'));
    await waitFor(() => expect(put).not.toBeNull());
    expect(put).toMatchObject({ signup_mode: 'invite_only', ai_enabled: false, ai_monthly_budget_chf: 45 });
  });

  it('utilisateurs : recherche, don manuel (statut « Soutien »), retrait, lien de réinitialisation par e-mail', async () => {
    let recorded: unknown = null;
    let supporter: unknown = null;
    const fetchMock = superApi({
      'GET /api/superadmin/users': () => ({ status: 200, body: [{ ...USER, supporter_until: '2099-03-02T00:00:00Z' }] }),
      'GET /api/superadmin/donations': () => ({ status: 200, body: [] }),
      'POST /api/superadmin/users/9/donations': (init) => {
        recorded = bodyOf(init);
        return { status: 201, body: {} };
      },
      'POST /api/superadmin/users/9/supporter': (init) => {
        supporter = bodyOf(init);
        return { status: 200, body: { ...USER, supporter_until: null } };
      },
      'POST /api/superadmin/users/9/reset-email': () => ({ status: 204 }),
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    await user.click(await screen.findByTestId('sa-tab-users'));
    await user.type(await screen.findByTestId('sa-user-search'), 'marc');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/superadmin/users?q=marc')).toBe(true));
    await user.click((await screen.findAllByTestId('sa-user-item'))[0]!);
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/superadmin/donations?user=9')).toBe(true));
    // Montant invalide : refusé côté client.
    await user.click(await screen.findByTestId('sa-donation-record'));
    expect(await screen.findByText('Montant : entre 0,01 et 100 000.')).toBeInTheDocument();
    await user.selectOptions(screen.getByTestId('sa-donation-source'), 'paypal');
    await user.selectOptions(screen.getByTestId('sa-donation-currency'), 'EUR');
    await user.type(screen.getByTestId('sa-donation-amount'), '25,50');
    await user.type(screen.getByTestId('sa-donation-ref'), 'PP-42');
    await user.click(screen.getByTestId('sa-donation-record'));
    await waitFor(() => expect(recorded).toMatchObject({ source: 'paypal', amount_cents: 2550, currency: 'EUR', external_ref: 'PP-42' }));
    expect((recorded as { donated_on: string }).donated_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(recorded).not.toHaveProperty('user_id');
    await user.click(screen.getByTestId('sa-user-supporter-remove'));
    await waitFor(() => expect(supporter).toEqual({ months: 0 }));
    await user.click(screen.getByTestId('sa-user-reset-email'));
    await waitFor(() => expect(calls(fetchMock, 'POST /api/superadmin/users/9/reset-email')).toHaveLength(1));
    // Composants admin réutilisés (désactivation, suppression), sans réglages hérités.
    expect(screen.getByTestId('admin-user-disable')).toBeInTheDocument();
    expect(screen.queryByTestId('admin-user-quota')).not.toBeInTheDocument();
  });

  it('dons : statistiques, filtre « à rattacher », rattachement par recherche, annulation', async () => {
    const donation = (over: Partial<AdminDonation>): AdminDonation => ({
      id: 1, user_id: null, username: null, display_name: null, account_deleted: false, source: 'stripe', amount_cents: 2000, currency: 'CHF',
      external_ref: 'cs_test_1', donated_at: '2026-12-01T10:00:00Z', valid_until: null, status: 'completed', created_by: null, created_at: '2026-12-01T10:00:00Z',
      ...over,
    });
    let linked = '';
    let cancelled = '';
    const fetchMock = superApi({
      'GET /api/superadmin/donations/stats': () => ({
        status: 200,
        body: { by_month: [{ month: '2026-11', count: 0, total_chf: 0 }, { month: '2026-12', count: 2, total_chf: 45 }], supporters_active: 3, unlinked: 1, total_chf_12m: 45 },
      }),
      'GET /api/superadmin/donations': () => ({
        status: 200,
        body: [donation({}), donation({ id: 2, user_id: 9, username: 'marc', display_name: 'Marc', source: 'twint', amount_cents: 2500, external_ref: null })],
      }),
      'PUT /api/superadmin/donations/1/user/9': () => {
        linked = 'ok';
        return { status: 200, body: donation({ user_id: 9 }) };
      },
      'POST /api/superadmin/donations/2/cancel': () => {
        cancelled = 'ok';
        return { status: 200, body: donation({ id: 2, status: 'cancelled' }) };
      },
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    await user.click(await screen.findByTestId('sa-tab-donations'));
    expect(await screen.findByTestId('sa-donations-total')).toHaveTextContent('45');
    expect(screen.getByTestId('sa-donations-unlinked')).toHaveTextContent('1');
    expect(screen.getByTestId('sa-donations-chart')).toBeInTheDocument();
    const items = await screen.findAllByTestId('sa-donation-item');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Non rattaché');
    expect(items[1]).toHaveTextContent('Marc');
    await user.selectOptions(screen.getByTestId('sa-donations-filter'), 'unlinked');
    await waitFor(() => expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/superadmin/donations?unlinked=true')).toBe(true));
    await user.click((await screen.findAllByTestId('sa-donation-link'))[0]!);
    await user.type(await screen.findByTestId('sa-donation-link-search'), 'marc');
    await user.keyboard('{Enter}');
    await user.click(await screen.findByTestId('sa-donation-link-choose'));
    await waitFor(() => expect(linked).toBe('ok'));
    await user.selectOptions(screen.getByTestId('sa-donations-filter'), 'all');
    const cancelButtons = await screen.findAllByTestId('sa-donation-cancel');
    await user.click(cancelButtons[1]!);
    await user.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(cancelled).toBe('ok'));
  });

  it('codes d’invitation : création (code affiché une fois), liste, suppression', async () => {
    let codes: InviteCodeInfo[] = [];
    let created: unknown = null;
    const fetchMock = superApi({
      'GET /api/superadmin/invite-codes': () => ({ status: 200, body: codes }),
      'POST /api/superadmin/invite-codes': (init) => {
        created = bodyOf(init);
        const info: InviteCodeInfo = {
          id: 3,
          uses_total: 10,
          uses_left: 10,
          created_at: '2026-12-02T10:00:00Z',
          expires_at: '2099-12-09T10:00:00Z',
          revoked: false,
        };
        codes = [info];
        return { status: 201, body: { ...info, code: 'AMIS-2026' } };
      },
      'DELETE /api/superadmin/invite-codes/3': () => {
        codes = [];
        return { status: 204 };
      },
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    await user.click(await screen.findByTestId('sa-tab-invites'));
    const uses = await screen.findByTestId('sa-invite-uses');
    await user.clear(uses);
    await user.type(uses, '10');
    await user.selectOptions(screen.getByTestId('sa-invite-days'), '30');
    await user.click(screen.getByTestId('sa-invite-create'));
    expect(await screen.findByTestId('sa-invite-code')).toHaveTextContent('AMIS-2026');
    expect(created).toEqual({ uses: 10, expires_in_days: 30 });
    expect(await screen.findByTestId('sa-invite-item')).toHaveTextContent('10 / 10 utilisations restantes');
    await user.click(screen.getByTestId('sa-invite-delete'));
    await user.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(calls(fetchMock, 'DELETE /api/superadmin/invite-codes/3')).toHaveLength(1));
  });
});
