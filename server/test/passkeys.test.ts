/**
 * Passkeys (WebAuthn) avec un authentificateur simulé produisant de vraies réponses vérifiées par
 * @simplewebauthn/server : options (RP ID, UV, identifiants découvrables, exclusion), enregistrement, connexion
 * découvrable, réauthentification, compteur, défis à usage unique et expirés, origine, gestion des passkeys.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { MeResponse, PasskeyInfo, PasskeyOptionsResponse, PasskeyRegisteredResponse, WebAuthnJSON } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { createSession } from '../src/plugins/auth';
import { advance, createAccount, errorOf, post } from './auth.helpers';
import { createUserWithSession, makeApp, sessionCookie, type TestContext } from './helpers';
import { FakeAuthenticator } from './webauthn.helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function options(url: string, cookie?: string): Promise<PasskeyOptionsResponse> {
  const res = await post(ctx, url, {}, cookie ? { cookie } : {});
  expect(res.statusCode, res.body).toBe(200);
  return res.json<PasskeyOptionsResponse>();
}

/** Enregistre une passkey pour la session `cookie` ; renvoie la réponse et le cookie (éventuellement tourné). */
async function register(cookie: string, auth: FakeAuthenticator, name = 'iPhone') {
  const { options: opts, flow } = await options('/api/account/passkeys/options', cookie);
  const res = await post(ctx, '/api/account/passkeys/verify', { flow, response: auth.register(opts), name }, { cookie });
  return res;
}

let ipSeq = 0;
/** Connexion par passkey (IP différente à chaque essai : la limitation par IP n'interfère pas). */
async function passkeyLogin(auth: FakeAuthenticator, overrides: Parameters<FakeAuthenticator['authenticate']>[1] = {}) {
  const { options: opts, flow } = await options('/api/auth/passkey/login/options');
  return post(ctx, '/api/auth/passkey/login/verify', { flow, response: auth.authenticate(opts, overrides) }, { ip: `10.77.0.${++ipSeq}` });
}

describe('passkeys : options', () => {
  it('enregistrement : RP ID = hôte de PUBLIC_URL, UV et identifiant découvrable requis, exclusion des existantes', async () => {
    ctx = await makeApp({ publicUrl: 'https://fit.example.ch', allowedOrigins: ['https://fit.example.ch'] });
    const cookie = await createUserWithSession(ctx.app, { username: 'alice', reauth: true });
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, transports, name, created_at) VALUES ('ancienne', (SELECT id FROM users WHERE username = 'alice'), x'00', '[\"internal\"]', 'Mac', 'x')");
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/account/passkeys/options',
      cookies: { '__Host-fw_session': cookie },
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(200);
    const { options: o, flow } = res.json<PasskeyOptionsResponse>();
    expect(flow).toMatch(/^[\w-]{43}$/);
    expect(o).toMatchObject({
      rp: { id: 'fit.example.ch', name: 'FitWebApp' },
      user: { name: 'alice' },
      attestation: 'none',
      authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
      excludeCredentials: [{ id: 'ancienne', type: 'public-key', transports: ['internal'] }],
    });
    // Défi stocké côté serveur (haché par flux), 5 minutes.
    const ch = get<{ purpose: string; challenge: string; expires_at: string }>(ctx.db, 'SELECT purpose, challenge, expires_at FROM webauthn_challenges');
    expect(ch).toEqual({ purpose: 'register', challenge: o.challenge, expires_at: new Date(ctx.clock.now.getTime() + 5 * 60_000).toISOString() });
  });

  it('connexion : découvrable (aucune liste), UV requise ; réauthentification : passkeys du compte', async () => {
    ctx = await makeApp();
    const { options: o } = await options('/api/auth/passkey/login/options');
    expect(o).toMatchObject({ rpId: 'localhost', userVerification: 'required' });
    expect(o.allowCredentials ?? []).toEqual([]);
    const cookie = await createUserWithSession(ctx.app, { username: 'bob' });
    const none = await post(ctx, '/api/auth/reauth/passkey/options', {}, { cookie });
    expect(none.statusCode).toBe(409);
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('cle-bob', (SELECT id FROM users WHERE username = 'bob'), x'00', 'iPhone', 'x')");
    const { options: r } = await options('/api/auth/reauth/passkey/options', cookie);
    expect(r.allowCredentials).toEqual([{ id: 'cle-bob', type: 'public-key', transports: [] }]);
    expect(r.userVerification).toBe('required');
  });
});

describe('passkeys : parcours complet', () => {
  it('session restreinte → 1re passkey (codes de secours, session pleine) → connexion découvrable → réauthentification', async () => {
    ctx = await makeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'alice', restricted: true });
    run(ctx.db, "UPDATE users SET status = 'pending' WHERE username = 'alice'");
    const auth = new FakeAuthenticator();
    const res = await register(cookie, auth, 'iPhone d’Alice');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json<PasskeyRegisteredResponse>();
    expect(body.passkey).toMatchObject({ id: auth.id, name: 'iPhone d’Alice', backed_up: true, last_used_at: null });
    expect(body.recovery_codes).toHaveLength(10);
    // Rotation : l'ancien jeton (restreint) n'est plus valable, le nouveau est une session pleine.
    const full = sessionCookie(res);
    expect(full).not.toBe(cookie);
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).statusCode).toBe(401);
    const meFull = (await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: full } })).json<MeResponse>();
    expect(meFull).toMatchObject({ needs_2fa_setup: false, user: { passkey_count: 1, recovery_codes_left: 10 } });
    expect(meFull.reauth_until).not.toBeNull();
    expect(get(ctx.db, "SELECT status FROM users WHERE username = 'alice'")).toEqual({ status: 'active' });
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: full } })).statusCode).toBe(200);

    // Connexion sans nom d'utilisateur.
    const login = await passkeyLogin(auth);
    expect(login.statusCode, login.body).toBe(200);
    expect(login.json<MeResponse>()).toMatchObject({ user: { username: 'alice' }, needs_2fa_setup: false });
    const loginCookie = sessionCookie(login);
    const stored = get<{ counter: number; last_used_at: string; backed_up: number }>(ctx.db, 'SELECT counter, last_used_at, backed_up FROM passkeys');
    expect(stored).toEqual({ counter: 1, last_used_at: ctx.clock.now.toISOString(), backed_up: 1 });
    expect(get(ctx.db, 'SELECT auth_method FROM auth_sessions WHERE id = (SELECT id FROM auth_sessions ORDER BY created_at DESC, rowid DESC LIMIT 1)')).toEqual({ auth_method: 'passkey' });

    // Réauthentification.
    advance(ctx, 11 * 60_000);
    const { options: o, flow } = await options('/api/auth/reauth/passkey/options', loginCookie);
    const reauth = await post(ctx, '/api/auth/reauth/passkey/verify', { flow, response: auth.authenticate(o) }, { cookie: loginCookie });
    expect(reauth.statusCode, reauth.body).toBe(200);
    expect(reauth.json<MeResponse>().reauth_until).toBe(new Date(ctx.clock.now.getTime() + 10 * 60_000).toISOString());
    expect(sessionCookie(reauth)).not.toBe(loginCookie);
    const events = all<{ event: string }>(ctx.db, 'SELECT event FROM audit_log ORDER BY id').map((e) => e.event);
    expect(events).toEqual(['passkey_added', 'login_success']);
  });

  it('défi à usage unique, expiré après 5 min, mauvaise origine, compteur qui régresse, UV absente → refus', async () => {
    ctx = await makeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'alice', reauth: true });
    const auth = new FakeAuthenticator();
    expect((await register(cookie, auth)).statusCode).toBe(200);

    // Rejeu du même flux.
    const { options: o, flow } = await options('/api/auth/passkey/login/options');
    const response = auth.authenticate(o);
    expect((await post(ctx, '/api/auth/passkey/login/verify', { flow, response })).statusCode).toBe(200);
    const replay = await post(ctx, '/api/auth/passkey/login/verify', { flow, response });
    expect(replay.statusCode).toBe(401);
    expect(errorOf(replay).message).toMatch(/expirée/);

    // Défi expiré.
    const late = await options('/api/auth/passkey/login/options');
    advance(ctx, 5 * 60_000 + 1);
    expect((await post(ctx, '/api/auth/passkey/login/verify', { flow: late.flow, response: auth.authenticate(late.options) })).statusCode).toBe(401);

    // Origine étrangère, défi falsifié, compteur rejoué, sans vérification de l'utilisateur.
    expect((await passkeyLogin(auth, { origin: 'https://evil.example' })).statusCode).toBe(401);
    expect((await passkeyLogin(auth, { challenge: 'AAAA' })).statusCode).toBe(401);
    expect((await passkeyLogin(auth, { counter: 1 })).statusCode).toBe(401);
    auth.userVerified = false;
    expect((await passkeyLogin(auth)).statusCode).toBe(401);
    auth.userVerified = true;

    // Passkey inconnue.
    const stranger = new FakeAuthenticator();
    expect((await passkeyLogin(stranger)).statusCode).toBe(401);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'login_failure'").length).toBeGreaterThanOrEqual(5);
  });

  it('enregistrement : défi lié à la session, mauvaise origine refusée, doublon refusé ; compte désactivé', async () => {
    ctx = await makeApp();
    const a = await createUserWithSession(ctx.app, { username: 'alice', reauth: true });
    const b = await createUserWithSession(ctx.app, { username: 'bob', reauth: true });
    const auth = new FakeAuthenticator();
    const { options: o, flow } = await options('/api/account/passkeys/options', a);
    // Le flux d'Alice ne peut pas servir à Bob.
    expect((await post(ctx, '/api/account/passkeys/verify', { flow, response: auth.register(o) }, { cookie: b })).statusCode).toBe(401);
    const o2 = await options('/api/account/passkeys/options', a);
    const bad = await post(ctx, '/api/account/passkeys/verify', { flow: o2.flow, response: auth.register(o2.options, { origin: 'https://evil.example' }) }, { cookie: a });
    expect(bad.statusCode).toBe(400);
    expect((await register(a, auth)).statusCode).toBe(200);
    const dup = await register(b, auth);
    expect(dup.statusCode).toBe(409);
    run(ctx.db, "UPDATE users SET status = 'disabled' WHERE username = 'alice'");
    expect((await passkeyLogin(auth)).statusCode).toBe(401);
  });

  it('gestion : liste, renommage, suppression (réauth), refus de supprimer la dernière méthode 2FA (admin)', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice', totp: false, role: 'admin' });
    const restricted = createSession(ctx.db, ctx.clock.now, { userId: alice.id, authMethod: 'passkey', reauth: true });
    const k1 = new FakeAuthenticator();
    const k2 = new FakeAuthenticator({ backedUp: false });
    // Admin sans 2FA : session restreinte, tournée à l'ajout de la 1re passkey.
    const first = await register(restricted, k1, 'iPhone');
    expect(first.statusCode).toBe(200);
    const cookie = sessionCookie(first);
    const second = await register(cookie, k2, 'Clé USB');
    expect(second.statusCode).toBe(200);
    expect(second.json<PasskeyRegisteredResponse>().recovery_codes).toBeUndefined(); // pas la 1re méthode
    const list = (await ctx.app.inject({ url: '/api/account/passkeys', cookies: { fw_session: cookie } })).json<PasskeyInfo[]>();
    expect(list.map((p) => [p.name, p.backed_up])).toEqual([
      ['iPhone', true],
      ['Clé USB', false],
    ]);
    const renamed = await ctx.app.inject({ method: 'PATCH', url: `/api/account/passkeys/${k2.id}`, cookies: { fw_session: cookie }, payload: { name: 'Clé de secours' } });
    expect(renamed.json<PasskeyInfo>().name).toBe('Clé de secours');
    const xss = await ctx.app.inject({ method: 'PATCH', url: `/api/account/passkeys/${k2.id}`, cookies: { fw_session: cookie }, payload: { name: '<img src=x>' } });
    expect(xss.statusCode).toBe(400);

    advance(ctx, 11 * 60_000);
    const del = () => ctx.app.inject({ method: 'DELETE', url: `/api/account/passkeys/${k2.id}`, cookies: { fw_session: cookie } });
    expect(errorOf(await del()).code).toBe('REAUTH_REQUIRED');
    run(ctx.db, 'UPDATE auth_sessions SET reauth_at = ?', ctx.clock.now.toISOString());
    expect((await del()).statusCode).toBe(204);
    const last = await ctx.app.inject({ method: 'DELETE', url: `/api/account/passkeys/${k1.id}`, cookies: { fw_session: cookie } });
    expect(last.statusCode).toBe(409);
    expect(errorOf(last).message).toMatch(/dernière méthode/);
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'passkey_removed'")).toEqual([{ details: '{"name":"Clé de secours"}' }]);
  });

  it('options d’enregistrement hors session restreinte : réauthentification exigée', async () => {
    ctx = await makeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'alice' });
    const res = await post(ctx, '/api/account/passkeys/options', {}, { cookie });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('REAUTH_REQUIRED');
  });

  it('session restreinte d’un compte dont la 2FA a été configurée ailleurs : plus d’ajout sans réauthentification', async () => {
    ctx = await makeApp();
    const restricted = await createUserWithSession(ctx.app, { username: 'alice', restricted: true });
    const other = createSession(ctx.db, ctx.clock.now, {
      userId: get<{ id: number }>(ctx.db, "SELECT id FROM users WHERE username = 'alice'")!.id,
      authMethod: 'invitation',
      restricted: true,
    });
    expect((await register(other, new FakeAuthenticator())).statusCode).toBe(200);
    // La 1re session restreinte a été révoquée.
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: restricted } })).statusCode).toBe(401);
  });

  it('WebAuthnJSON : le corps est validé strictement', async () => {
    ctx = await makeApp();
    const res = await post(ctx, '/api/auth/passkey/login/verify', { flow: 'x', response: {}, user_id: 1 } as Record<string, unknown>);
    expect(res.statusCode).toBe(400);
    const res2 = await post(ctx, '/api/auth/passkey/login/options', { username: 'alice' } as WebAuthnJSON);
    expect(res2.statusCode).toBe(400);
  });
});
