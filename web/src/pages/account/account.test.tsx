import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminUser, MeResponse, SessionInfo } from '@shared/types';
import { App, createQueryClient } from '../../App';
import { bodyOf, mockApi } from '../../test/mockApi';
import { fakeWebAuthn, headersOf, meFixture, REAUTH, UNAUTH, userFixture } from '../../test/accountFixtures';
import { setWebAuthnDriver } from '../../lib/passkey';
import { memoryKV, workoutStore } from '../../lib/workoutStore';
import { AuditList, LAST_METHOD_MESSAGE } from './SecurityPage';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const CODES = ['AAAA-BBBB', 'CCCC-DDDD', 'EEEE-FFFF', 'GGGG-HHHH', 'JJJJ-KKKK', 'LLLL-MMMM', 'NNNN-PPPP', 'QQQQ-RRRR', 'SSSS-TTTT', 'UUUU-VVVV'];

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

describe('Connexion', () => {
  it('passkey découvrable (Face ID) → session ouverte', async () => {
    const webauthn = fakeWebAuthn();
    let session: MeResponse | null = null;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (session ? { status: 200, body: session } : { status: 401, body: UNAUTH }),
      'POST /api/auth/passkey/login/options': () => ({ status: 200, body: { options: { challenge: 'c1' }, flow: 'f1' } }),
      'POST /api/auth/passkey/login/verify': (init) => {
        expect(bodyOf(init)).toEqual({ flow: 'f1', response: expect.objectContaining({ id: 'cred-1' }) });
        session = meFixture();
        return { status: 200, body: session };
      },
    });
    renderAt('/journal');
    const button = await screen.findByTestId('login-passkey');
    expect(button).toHaveTextContent('Se connecter avec Face ID');
    await waitFor(() => expect(calls(fetchMock, 'POST /api/auth/passkey/login/options')).toHaveLength(1));
    await userEvent.click(button);
    expect(await screen.findByRole('heading', { level: 1, name: 'Journal' })).toBeInTheDocument();
    expect(webauthn.authenticate).toHaveBeenCalledWith({ challenge: 'c1' }, false);
    // Options préparées à l'avance : aucun aller-retour supplémentaire au toucher.
    expect(calls(fetchMock, 'POST /api/auth/passkey/login/options')).toHaveLength(1);
    expect(headersOf(calls(fetchMock, 'POST /api/auth/passkey/login/verify')[0]?.[1] as RequestInit).get('X-FW-Requested-With')).toBe(
      'fitwebapp',
    );
  });

  it('passkey annulée par l’utilisateur : pas de message d’erreur, nouvel essai possible', async () => {
    fakeWebAuthn({ authenticate: vi.fn(async () => Promise.reject(new DOMException('annulé', 'NotAllowedError'))) });
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'POST /api/auth/passkey/login/options': () => ({ status: 200, body: { options: {}, flow: 'f' } }),
    });
    renderAt('/connexion');
    await userEvent.click(await screen.findByTestId('login-passkey'));
    await waitFor(() => expect(screen.getByTestId('login-passkey')).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByTestId('login-error')).not.toBeInTheDocument();
  });

  it('mot de passe puis code TOTP (soumission automatique au 6e chiffre, collage accepté)', async () => {
    fakeWebAuthn();
    let session: MeResponse | null = null;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (session ? { status: 200, body: session } : { status: 401, body: UNAUTH }),
      'POST /api/auth/login': (init) => {
        expect(bodyOf(init)).toEqual({ username: 'lea', password: 'une phrase de passe' });
        return { status: 200, body: { status: 'totp_required', ticket: 't-1' } };
      },
      'POST /api/auth/login/totp': (init) => {
        const b = bodyOf<{ ticket: string; code: string }>(init);
        if (b.code !== '123456') return { status: 401, body: { error: { code: 'UNAUTHORIZED', message: 'Code incorrect.' } } };
        session = meFixture();
        return { status: 200, body: session };
      },
    });
    renderAt('/connexion');
    await userEvent.click(await screen.findByTestId('login-use-password'));
    await userEvent.type(screen.getByTestId('login-username'), 'Lea');
    await userEvent.type(screen.getByTestId('login-password'), 'une phrase de passe');
    await userEvent.click(screen.getByTestId('login-submit'));

    const otp = await screen.findByTestId('totp-input');
    expect(otp).toHaveAttribute('inputmode', 'numeric');
    expect(otp).toHaveAttribute('autocomplete', 'one-time-code');
    await userEvent.type(otp, '000000');
    expect(await screen.findByText('Code incorrect ou expiré.')).toBeInTheDocument();
    expect(otp).toHaveValue('');

    otp.focus();
    await userEvent.paste('123 456');
    expect(await screen.findByRole('heading', { level: 1, name: "Aujourd'hui" })).toBeInTheDocument();
    expect(calls(fetchMock, 'POST /api/auth/login/totp')).toHaveLength(2);
  });

  it('code de secours à la place du code TOTP', async () => {
    let session: MeResponse | null = null;
    mockApi({
      'GET /api/auth/me': () => (session ? { status: 200, body: session } : { status: 401, body: UNAUTH }),
      'POST /api/auth/login': () => ({ status: 200, body: { status: 'totp_required', ticket: 't-2' } }),
      'POST /api/auth/login/totp': (init) => {
        expect(bodyOf(init)).toEqual({ ticket: 't-2', recovery_code: 'ABCD-2345' });
        session = meFixture();
        return { status: 200, body: session };
      },
    });
    renderAt('/connexion');
    await userEvent.type(await screen.findByTestId('login-username'), 'lea');
    await userEvent.type(screen.getByTestId('login-password'), 'une phrase de passe');
    await userEvent.click(screen.getByTestId('login-submit'));
    await userEvent.click(await screen.findByTestId('totp-use-recovery'));
    const input = screen.getByTestId('recovery-input');
    await userEvent.type(input, 'abcd2345');
    expect(input).toHaveValue('ABCD-2345');
    await userEvent.type(input, '{Enter}');
    expect(await screen.findByRole('heading', { level: 1, name: "Aujourd'hui" })).toBeInTheDocument();
  });

  it('limitation : message « Trop de tentatives » du serveur', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'POST /api/auth/login': () => ({
        status: 429,
        body: { error: { code: 'RATE_LIMITED', message: 'Trop de tentatives, réessayez dans 15 min.' } },
      }),
    });
    renderAt('/connexion');
    await userEvent.type(await screen.findByTestId('login-username'), 'lea');
    await userEvent.type(screen.getByTestId('login-password'), 'x');
    await userEvent.click(screen.getByTestId('login-submit'));
    expect(await screen.findByText('Trop de tentatives, réessayez dans 15 min.')).toBeInTheDocument();
  });
});

describe('Session restreinte', () => {
  it('sans 2FA, toute page renvoie vers l’assistant ; aucune navigation', async () => {
    mockApi({
      'GET /api/auth/me': () => ({
        status: 200,
        body: meFixture({ needs_2fa_setup: true, user: { passkey_count: 0, totp_enabled: false } }),
      }),
    });
    renderAt('/journal');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sécurisez votre compte' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/securite/configurer');
    expect(screen.queryByTestId('nav-journal')).not.toBeInTheDocument();
    window.history.pushState({}, '', '/profil/securite');
    renderAt('/admin');
    await waitFor(() => expect(window.location.pathname).toBe('/securite/configurer'));
  });
});

describe('Invitation', () => {
  const preview = {
    valid: true,
    role: 'user',
    suggested_name: 'Léa',
    claims_existing_data: true,
    expires_at: '2099-01-01T00:00:00Z',
  };

  function inviteApi(extra: Parameters<typeof mockApi>[0] = {}) {
    const state: { me: MeResponse | null } = { me: null };
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (state.me ? { status: 200, body: state.me } : { status: 401, body: UNAUTH }),
      'GET /api/invitations/tok-123': () => ({ status: 200, body: preview }),
      'POST /api/invitations/accept': (init) => {
        const b = bodyOf<{ password?: string }>(init);
        state.me = meFixture({
          needs_2fa_setup: true,
          onboarded: true,
          user: { has_password: Boolean(b.password), passkey_count: 0, totp_enabled: false, recovery_codes_left: 0 },
        });
        return { status: 200, body: state.me };
      },
      ...extra,
    });
    return { state, fetchMock };
  }

  it('passkey : jeton lu dans le fragment puis retiré, compte créé, passkey, codes de secours', async () => {
    const webauthn = fakeWebAuthn();
    const { state, fetchMock } = inviteApi({
      'POST /api/account/passkeys/options': () => ({ status: 200, body: { options: { challenge: 'r' }, flow: 'reg-1' } }),
      'POST /api/account/passkeys/verify': (init) => {
        expect(bodyOf(init)).toMatchObject({ flow: 'reg-1', name: expect.any(String) });
        state.me = meFixture({ user: { has_password: false, passkey_count: 1, totp_enabled: false, recovery_codes_left: 10 } });
        return { status: 200, body: { passkey: { id: 'p1', name: 'iPhone' }, recovery_codes: CODES } };
      },
    });
    renderAt('/invitation#tok-123');
    expect(await screen.findByTestId('inv-claims-data')).toHaveTextContent('Vos données existantes seront rattachées à ce compte');
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain('tok-123');
    expect(screen.getByTestId('inv-display-name')).toHaveValue('Léa');

    await userEvent.type(screen.getByTestId('inv-username'), 'Lea.M');
    expect(screen.getByTestId('inv-choose-passkey')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('inv-password')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('inv-submit'));

    const acceptBody = bodyOf(calls(fetchMock, 'POST /api/invitations/accept')[0]?.[1] as RequestInit);
    // Phase 12 : langue + pays choisis avant la connexion et fuseau de l'appareil (préférences initiales du compte).
    expect(acceptBody).toEqual({
      token: 'tok-123',
      username: 'lea.m',
      display_name: 'Léa',
      locale: 'fr-CH',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      theme: 'auto',
      comfort: false,
    });

    await userEvent.click(await screen.findByTestId('setup-passkey'));
    expect(webauthn.register).toHaveBeenCalledWith({ challenge: 'r' });
    const codes = await screen.findByTestId('recovery-codes');
    expect(within(codes).getAllByRole('listitem')).toHaveLength(10);
    const cont = screen.getByTestId('recovery-continue');
    expect(cont).toBeDisabled();
    await userEvent.click(screen.getByTestId('recovery-ack'));
    await userEvent.click(cont);
    expect(await screen.findByRole('heading', { level: 1, name: "Aujourd'hui" })).toBeInTheDocument();
    expect(sessionStorage.getItem('fw-invite-token')).toBeNull();
  });

  it('mot de passe + TOTP : robustesse, QR local, secret groupé, code de vérification, codes de secours', async () => {
    fakeWebAuthn();
    const { state, fetchMock } = inviteApi({
      'POST /api/account/totp/setup': () => ({
        status: 200,
        body: { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/FitWebApp:lea?secret=JBSWY3DPEHPK3PXP&issuer=FitWebApp' },
      }),
      'POST /api/account/totp/enable': (init) => {
        expect(bodyOf(init)).toEqual({ code: '246810' });
        state.me = meFixture({ user: { passkey_count: 0, totp_enabled: true, recovery_codes_left: 10 } });
        return { status: 200, body: { recovery_codes: CODES } };
      },
    });
    renderAt('/invitation#tok-123');
    await userEvent.type(await screen.findByTestId('inv-username'), 'lea');
    await userEvent.click(screen.getByTestId('inv-choose-password'));
    const pwd = screen.getByTestId('inv-password');
    expect(pwd).toHaveAttribute('autocomplete', 'new-password');
    await userEvent.type(pwd, 'court');
    await userEvent.click(screen.getByTestId('inv-submit'));
    expect(calls(fetchMock, 'POST /api/invitations/accept')).toHaveLength(0);
    expect(screen.getAllByText(/Trop court/).length).toBeGreaterThan(0);

    await userEvent.clear(pwd);
    await userEvent.type(pwd, 'une phrase de passe solide');
    await userEvent.click(screen.getByTestId('inv-submit'));
    expect(bodyOf(calls(fetchMock, 'POST /api/invitations/accept')[0]?.[1] as RequestInit)).toMatchObject({
      password: 'une phrase de passe solide',
    });

    expect(await screen.findByTestId('totp-secret')).toHaveTextContent('JBSW Y3DP EHPK 3PXP');
    expect(screen.getByTestId('totp-qr')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('totp-verify-input'), '246810');
    await screen.findByTestId('recovery-codes');
    await userEvent.click(screen.getByTestId('recovery-ack'));
    await userEvent.click(screen.getByTestId('recovery-continue'));
    expect(await screen.findByRole('heading', { level: 1, name: "Aujourd'hui" })).toBeInTheDocument();
    expect(calls(fetchMock, 'POST /api/account/totp/setup')).toHaveLength(1);
  });

  it('invitation expirée ou inconnue → message clair', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/invitations/vieux': () => ({ status: 404, body: { error: { code: 'NOT_FOUND', message: 'x' } } }),
    });
    renderAt('/invitation#vieux');
    expect(await screen.findByText(/a expiré, a déjà été utilisé ou a été révoqué/)).toBeInTheDocument();
  });
});

describe('Réinitialisation', () => {
  const resetPreview = (remove_2fa: boolean) => ({
    valid: true,
    username: 'lea',
    display_name: 'Léa',
    remove_2fa,
    expires_at: '2099-01-01T00:00:00Z',
  });

  it('2FA conservée : nouveau mot de passe seulement, aucune session, message puis page de connexion', async () => {
    fakeWebAuthn();
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 401, body: UNAUTH }),
      'GET /api/reset/rst-1': () => ({ status: 200, body: resetPreview(false) }),
      'POST /api/reset/accept': () => ({ status: 200, body: { status: 'password_reset' } }),
      'POST /api/auth/passkey/login/options': () => ({ status: 200, body: { options: {}, flow: 'f' } }),
    });
    renderAt('/reinitialisation#rst-1');
    const pwd = await screen.findByTestId('reset-password');
    expect(window.location.href).not.toContain('rst-1');
    // Aucun choix de passkey : le lien ne sert qu'au mot de passe.
    expect(screen.queryByTestId('inv-choose-passkey')).not.toBeInTheDocument();
    expect(screen.getByText(/double authentification est conservée/)).toBeInTheDocument();
    await userEvent.type(pwd, 'court');
    await userEvent.click(screen.getByTestId('reset-submit'));
    expect(calls(fetchMock, 'POST /api/reset/accept')).toHaveLength(0);
    await userEvent.clear(pwd);
    await userEvent.type(pwd, 'une phrase de passe solide');
    await userEvent.click(screen.getByTestId('reset-submit'));
    expect(await screen.findByText('Mot de passe modifié, connectez-vous avec votre nouvelle méthode.')).toBeInTheDocument();
    expect(bodyOf(calls(fetchMock, 'POST /api/reset/accept')[0]?.[1] as RequestInit)).toEqual({
      token: 'rst-1',
      password: 'une phrase de passe solide',
    });
    await waitFor(() => expect(window.location.pathname).toBe('/connexion'));
    expect(await screen.findByTestId('login-passkey')).toBeInTheDocument();
    expect(sessionStorage.getItem('fw-reset-token')).toBeNull();
  });

  it('2FA retirée : choix de la méthode puis session restreinte → configuration de la 2FA', async () => {
    fakeWebAuthn();
    let me: MeResponse | null = null;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (me ? { status: 200, body: me } : { status: 401, body: UNAUTH }),
      'GET /api/reset/rst-2': () => ({ status: 200, body: resetPreview(true) }),
      'POST /api/reset/accept': () => {
        me = meFixture({ needs_2fa_setup: true, user: { passkey_count: 0, totp_enabled: false, recovery_codes_left: 0 } });
        return { status: 200, body: me };
      },
    });
    renderAt('/reinitialisation#rst-2');
    expect(await screen.findByText(/ont été retirées/)).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('inv-choose-password'));
    await userEvent.type(screen.getByTestId('inv-password'), 'une phrase de passe solide');
    await userEvent.click(screen.getByTestId('inv-submit'));
    await waitFor(() => expect(window.location.pathname).toBe('/securite/configurer'));
    expect(bodyOf(calls(fetchMock, 'POST /api/reset/accept')[0]?.[1] as RequestInit)).toEqual({
      token: 'rst-2',
      password: 'une phrase de passe solide',
    });
  });
});

describe('Sécurité du compte', () => {
  const sessions: SessionInfo[] = [
    {
      id: 's1',
      current: true,
      created_at: '2026-11-01T10:00:00Z',
      last_seen_at: '2026-12-01T10:00:00Z',
      ip: '100.64.0.1',
      user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
      auth_method: 'passkey',
    },
    {
      id: 's2',
      current: false,
      created_at: '2026-11-02T10:00:00Z',
      last_seen_at: '2026-11-30T10:00:00Z',
      ip: '203.0.113.7',
      user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      auth_method: 'password_totp',
    },
    {
      id: 's3',
      current: false,
      created_at: '2026-11-03T10:00:00Z',
      last_seen_at: '2026-11-29T10:00:00Z',
      ip: null,
      user_agent: null,
      auth_method: 'password_totp',
    },
  ];

  function securityApi(extra: Parameters<typeof mockApi>[0] = {}, me: MeResponse = meFixture()) {
    let current = [...sessions];
    return mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: me }),
      'GET /api/account/passkeys': () => ({
        status: 200,
        body: [{ id: 'p1', name: 'iPhone de Léa', created_at: '2026-11-01T10:00:00Z', last_used_at: null, backed_up: true }],
      }),
      'GET /api/account/sessions': () => ({ status: 200, body: current }),
      'DELETE /api/account/sessions': () => {
        current = current.filter((s) => s.current);
        return { status: 204 };
      },
      'GET /api/account/audit': () => ({
        status: 200,
        body: [
          { id: 2, at: '2026-12-01T10:00:00Z', event: 'login_failure', user_id: 1, actor_id: null, username: 'lea', actor_username: null, ip: '1.2.3.4', details: {} },
          { id: 1, at: '2026-12-01T09:00:00Z', event: 'passkey_added', user_id: 1, actor_id: null, username: 'lea', actor_username: null, ip: null, details: { name: '<b>x</b>' } },
        ],
      }),
      ...extra,
    });
  }

  it('réauthentification automatique (mot de passe + code) puis rejeu de la révocation de session', async () => {
    fakeWebAuthn();
    let reauthed = false;
    const sessionsRemoved: string[] = [];
    const fetchMock = securityApi({
      'DELETE /api/account/sessions/s2': () => {
        if (!reauthed) return { status: 403, body: REAUTH };
        sessionsRemoved.push('s2');
        return { status: 204 };
      },
      'GET /api/account/sessions': () => ({ status: 200, body: sessions.filter((s) => !sessionsRemoved.includes(s.id)) }),
      'POST /api/auth/reauth/passkey/options': () => ({ status: 200, body: { options: {}, flow: 'ra' } }),
      'POST /api/auth/reauth': (init) => {
        expect(bodyOf(init)).toEqual({ password: 'mon mot de passe', code: '654321' });
        reauthed = true;
        return { status: 200, body: { reauth_until: '2026-12-01T10:10:00Z' } };
      },
    });
    renderAt('/profil/securite');
    const items = await screen.findAllByTestId('session-item');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Application installée sur iPhone');
    expect(items[0]).toHaveTextContent('Cet appareil');
    expect(within(items[0] as HTMLElement).queryByTestId('session-revoke')).not.toBeInTheDocument();
    expect(items[1]).toHaveTextContent('Chrome sur Mac');
    expect(screen.getByTestId('passkey-item')).toHaveTextContent('Synchronisée iCloud');
    // Journal : libellés français, contenu rendu comme texte.
    expect(screen.getAllByTestId('audit-item')[0]).toHaveTextContent('Échec de connexion');
    expect(screen.getAllByTestId('audit-item')[1]).toHaveTextContent('Nom : <b>x</b>');

    await userEvent.click(within(items[1] as HTMLElement).getByTestId('session-revoke'));
    const sheet = await screen.findByTestId('reauth-sheet');
    expect(within(sheet).getByTestId('reauth-passkey')).toBeInTheDocument();
    await userEvent.type(within(sheet).getByTestId('reauth-password'), 'mon mot de passe');
    await userEvent.type(within(sheet).getByTestId('reauth-code'), '654321');
    await userEvent.click(within(sheet).getByTestId('reauth-submit'));

    await waitFor(() => expect(screen.getAllByTestId('session-item')).toHaveLength(2));
    expect(screen.queryByTestId('reauth-sheet')).not.toBeInTheDocument();
    expect(calls(fetchMock, 'DELETE /api/account/sessions/s2')).toHaveLength(2);
  });

  it('compte passkeys + mot de passe sans TOTP : la réauthentification par mot de passe demande un code de secours', async () => {
    fakeWebAuthn();
    let reauthed = false;
    securityApi(
      {
        'POST /api/account/recovery-codes': () =>
          reauthed ? { status: 200, body: { recovery_codes: ['AAAA-BBBB'] } } : { status: 403, body: REAUTH },
        'POST /api/auth/reauth/passkey/options': () => ({ status: 200, body: { options: {}, flow: 'ra' } }),
        'POST /api/auth/reauth': (init) => {
          // Le serveur refuse le mot de passe seul : un second facteur est toujours envoyé.
          expect(bodyOf(init)).toEqual({ password: 'mon mot de passe', recovery_code: 'CCCC-DDDD' });
          reauthed = true;
          return { status: 200, body: meFixture({ user: { totp_enabled: false } }) };
        },
      },
      meFixture({ user: { totp_enabled: false, passkey_count: 1, has_password: true } }),
    );
    renderAt('/profil/securite');
    await userEvent.click(await screen.findByTestId('recovery-regenerate'));
    await userEvent.click(await screen.findByTestId('confirm-delete'));
    const sheet = await screen.findByTestId('reauth-sheet');
    // Pas de bascule vers un code d'application inexistante : champ « Code de secours » directement.
    expect(within(sheet).queryByText('Utiliser le code de l’application')).not.toBeInTheDocument();
    await userEvent.type(within(sheet).getByTestId('reauth-password'), 'mon mot de passe');
    await userEvent.type(within(sheet).getByTestId('reauth-code'), 'ccccdddd');
    await userEvent.click(within(sheet).getByTestId('reauth-submit'));
    expect(await screen.findByText('AAAA-BBBB')).toBeInTheDocument();
  });

  it('réauthentification par passkey puis export JSON', async () => {
    const webauthn = fakeWebAuthn();
    let reauthed = false;
    const createObjectURL = vi.fn((_b: Blob) => 'blob:export');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    securityApi({
      'GET /api/account/export': () => (reauthed ? { status: 200, body: { user: { username: 'lea' }, weights: [] } } : { status: 403, body: REAUTH }),
      'POST /api/auth/reauth/passkey/options': () => ({ status: 200, body: { options: { challenge: 'x' }, flow: 'ra-1' } }),
      'POST /api/auth/reauth/passkey/verify': (init) => {
        expect(bodyOf(init)).toMatchObject({ flow: 'ra-1' });
        reauthed = true;
        return { status: 204 };
      },
    });
    renderAt('/profil/securite');
    await userEvent.click(await screen.findByTestId('account-export'));
    const sheet = await screen.findByTestId('reauth-sheet');
    await waitFor(() => expect(within(sheet).getByTestId('reauth-passkey')).toBeEnabled());
    await userEvent.click(within(sheet).getByTestId('reauth-passkey'));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(webauthn.authenticate).toHaveBeenCalled();
    const blob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(blob);
    });
    expect(JSON.parse(text)).toEqual({ user: { username: 'lea' }, weights: [] });
  });

  it('déconnecte tous les autres appareils', async () => {
    const fetchMock = securityApi();
    renderAt('/profil/securite');
    await userEvent.click(await screen.findByTestId('sessions-revoke-others'));
    await userEvent.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(screen.getAllByTestId('session-item')).toHaveLength(1));
    expect(calls(fetchMock, 'DELETE /api/account/sessions')).toHaveLength(1);
  });

  it('interdit de supprimer la dernière méthode 2FA (administrateur)', async () => {
    securityApi({}, meFixture({ user: { role: 'admin', passkey_count: 1, totp_enabled: false } }));
    renderAt('/profil/securite');
    await userEvent.click(await screen.findByTestId('passkey-delete'));
    expect(await screen.findByText(LAST_METHOD_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-delete')).not.toBeInTheDocument();
  });

  it('suppression du compte : double confirmation en tapant le nom d’utilisateur', async () => {
    const caches = { keys: vi.fn(async () => ['api-catalog']), delete: vi.fn(async () => true) };
    vi.stubGlobal('caches', caches);
    let deleted = false;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (deleted ? { status: 401, body: UNAUTH } : { status: 200, body: meFixture() }),
      'GET /api/account/passkeys': () => ({ status: 200, body: [] }),
      'GET /api/account/sessions': () => ({ status: 200, body: [] }),
      'GET /api/account/audit': () => ({ status: 200, body: [] }),
      'DELETE /api/account': () => {
        deleted = true;
        return { status: 204 };
      },
    });
    renderAt('/profil/securite');
    await userEvent.click(await screen.findByTestId('account-delete'));
    await userEvent.click(await screen.findByTestId('account-delete-continue'));
    const confirm = screen.getByTestId('account-delete-confirm');
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByTestId('account-delete-confirm-input'), 'lea');
    await userEvent.click(confirm);
    await waitFor(() => expect(calls(fetchMock, 'DELETE /api/account')).toHaveLength(1));
    await waitFor(() => expect(window.location.pathname).toBe('/connexion'));
    expect(calls(fetchMock, 'DELETE /api/account')).toHaveLength(1);
    expect(caches.delete).toHaveBeenCalledWith('api-catalog');
  });
});

describe('Déconnexion', () => {
  it('vide les caches api-* du service worker, la séance locale et React Query', async () => {
    const store = new Set(['api-catalog', 'media']);
    const caches = { keys: vi.fn(async () => [...store]), delete: vi.fn(async (n: string) => store.delete(n)) };
    vi.stubGlobal('caches', caches);
    let loggedIn = true;
    const fetchMock = mockApi({
      'GET /api/auth/me': () => (loggedIn ? { status: 200, body: meFixture() } : { status: 401, body: UNAUTH }),
      'POST /api/auth/logout': () => {
        loggedIn = false;
        return { status: 204 };
      },
    });
    const wipe = vi.spyOn(workoutStore, 'wipe');
    renderAt('/profil');
    expect(await screen.findByTestId('profile-account')).toHaveTextContent('Léa');
    expect(screen.queryByTestId('admin-link')).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('logout'));
    await waitFor(() => expect(window.location.pathname).toBe('/connexion'));
    expect(await screen.findByTestId('login-password')).toBeInTheDocument();
    expect([...store]).toEqual(['media']);
    expect(wipe).toHaveBeenCalled();
    const logoutCall = calls(fetchMock, 'POST /api/auth/logout')[0];
    expect(headersOf(logoutCall?.[1] as RequestInit).get('X-FW-Requested-With')).toBe('fitwebapp');
  });
});

describe('Journal d’audit (admin)', () => {
  it('affiche « par <admin> » quand l’auteur diffère du compte concerné', () => {
    render(
      <AuditList
        showUser
        entries={[
          { id: 3, at: '2026-12-01T10:00:00Z', event: 'user_disabled', user_id: 2, actor_id: 1, username: 'marc', actor_username: 'chef', ip: null, details: {} },
          { id: 2, at: '2026-12-01T09:00:00Z', event: 'user_reset', user_id: 2, actor_id: null, username: 'marc', actor_username: null, ip: null, details: {} },
          { id: 1, at: '2026-12-01T08:00:00Z', event: 'login_success', user_id: 1, actor_id: 1, username: 'chef', actor_username: 'chef', ip: null, details: {} },
        ]}
      />,
    );
    const items = screen.getAllByTestId('audit-item');
    expect(items[0]).toHaveTextContent('marc · par chef');
    expect(items[1]).not.toHaveTextContent('par ');
    expect(items[2]).not.toHaveTextContent('par ');
  });
});

describe('Administration', () => {
  const admin = meFixture({ user: { id: 1, username: 'admin', display_name: 'Admin', role: 'admin' } });
  const users: AdminUser[] = [
    {
      ...userFixture({ id: 1, username: 'admin', display_name: 'Admin', role: 'admin' }),
      status: 'active',
      last_login_at: '2026-12-01T09:00:00Z',
      ai_daily_limit: null,
      ai_used_today: 2,
      access_email: null,
    },
    {
      ...userFixture({ id: 2, username: 'marc', display_name: '<img src=x onerror=alert(1)>', passkey_count: 0, totp_enabled: true }),
      status: 'active',
      last_login_at: null,
      ai_daily_limit: 10,
      ai_used_today: 10,
      access_email: null,
    },
  ];

  it('lien visible pour l’admin, création d’une invitation : lien affiché une fois avec QR code', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: admin }),
      'GET /api/admin/users': () => ({ status: 200, body: users }),
      'GET /api/admin/invitations': () => ({ status: 200, body: [] }),
      'POST /api/admin/invitations': () => ({
        status: 201,
        body: {
          id: 7,
          role: 'admin',
          suggested_name: 'Paul',
          created_at: '2026-12-01T10:00:00Z',
          expires_at: '2026-12-04T10:00:00Z',
          used_at: null,
          revoked: false,
          url: 'https://fit.example.ch/invitation#secret-token',
        },
      }),
    });
    renderAt('/profil');
    await userEvent.click(await screen.findByTestId('admin-link'));
    const items = await screen.findAllByTestId('admin-user-item');
    expect(items).toHaveLength(2);
    // Nom affiché rendu comme texte (aucune balise interprétée).
    expect(items[1]).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(items[1]?.querySelector('img')).toBeNull();
    expect(items[1]).toHaveTextContent('10 / 10');

    await userEvent.click(screen.getByTestId('admin-tab-invitations'));
    await userEvent.click(await screen.findByTestId('admin-invite-create'));
    await userEvent.click(screen.getByTestId('admin-invite-role-admin'));
    await userEvent.type(screen.getByTestId('admin-invite-name'), 'Paul');
    await userEvent.selectOptions(screen.getByTestId('admin-invite-duration'), '72');
    await userEvent.click(screen.getByTestId('admin-invite-submit'));
    expect(await screen.findByTestId('admin-invite-url')).toHaveTextContent('https://fit.example.ch/invitation#secret-token');
    expect(screen.getByRole('img', { name: 'QR code du lien' })).toBeInTheDocument();

    const post = calls(fetchMock, 'POST /api/admin/invitations')[0]?.[1] as RequestInit;
    expect(bodyOf(post)).toEqual({ role: 'admin', suggested_name: 'Paul', access_email: null, expires_in_hours: 72 });
    expect(headersOf(post).get('X-FW-Requested-With')).toBe('fitwebapp');
  });

  it('lien de réinitialisation avec retrait de la 2FA', async () => {
    const fetchMock = mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: admin }),
      'GET /api/admin/users': () => ({ status: 200, body: users }),
      'POST /api/admin/users/2/reset': () => ({
        status: 200,
        body: { url: 'https://fit.example.ch/reinitialisation#r', expires_at: '2026-12-02T10:00:00Z' },
      }),
    });
    renderAt('/admin');
    const items = await screen.findAllByTestId('admin-user-item');
    await userEvent.click(items[1] as HTMLElement);
    await userEvent.click(await screen.findByTestId('admin-user-reset-remove2fa'));
    await userEvent.click(screen.getByTestId('admin-user-reset'));
    expect(await screen.findByTestId('admin-reset-url')).toHaveTextContent('https://fit.example.ch/reinitialisation#r');
    expect(bodyOf(calls(fetchMock, 'POST /api/admin/users/2/reset')[0]?.[1] as RequestInit)).toEqual({ remove_2fa: true });
  });

  it('réauthentification annulée → écran « Confirmation requise »', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: admin }),
      'GET /api/admin/users': () => ({ status: 403, body: REAUTH }),
    });
    renderAt('/admin');
    const sheet = await screen.findByTestId('reauth-sheet');
    expect(sheet).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    expect(await screen.findByText('Confirmation requise')).toBeInTheDocument();
  });
});
