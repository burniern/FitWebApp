/**
 * Connexion (docs/SECURITE.md §3 et §5.5) : mot de passe + TOTP / code de secours, anti-énumération, limitation
 * (IP, compte, globale, persistance), anti-rejeu TOTP, ticket expiré, sessions (cookie, rotation, expiration,
 * révocation), session restreinte, réauthentification.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { LoginResponse, MeResponse } from '../../shared/types';
import { buildApp } from '../src/app';
import { all, get, run } from '../src/db/index';
import { PUBLIC_ROUTES, createSession, sha256Hex } from '../src/plugins/auth';
import { PasswordHasher } from '../src/services/passwords';
import { regenerateRecoveryCodes } from '../src/services/recoveryCodes';
import {
  STRONG_PASSWORD,
  advance,
  createAccount,
  errorOf,
  loginFull,
  passwordStep,
  post,
  totpCode,
} from './auth.helpers';
import { TEST_SCRYPT_COST, createUserWithSession, makeApp, sessionCookie, userIdByName, type TestContext } from './helpers';
import { registeredRoutes } from './routes.helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

const DAY = 24 * 60 * 60 * 1000;
const me = (cookie: string) => ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: cookie } });

describe('connexion par mot de passe + TOTP', () => {
  it('mot de passe → ticket (5 min, haché, lié à l’IP) → code TOTP → session pleine (cookie httpOnly, jeton haché)', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const res = await post(ctx, '/api/auth/login', { username: 'Alice ', password: alice.password });
    expect(res.statusCode).toBe(200);
    const body = res.json<LoginResponse>();
    expect(body.status).toBe('totp_required');
    expect(res.cookies).toHaveLength(0); // aucune session avant le second facteur
    const ticket = (body as { ticket: string }).ticket;
    const row = get<{ id: string; ip: string; expires_at: string }>(ctx.db, 'SELECT id, ip, expires_at FROM login_tickets');
    expect(row).toEqual({ id: sha256Hex(ticket), ip: '127.0.0.1', expires_at: new Date(ctx.clock.now.getTime() + 5 * 60_000).toISOString() });

    const done = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) });
    expect(done.statusCode, done.body).toBe(200);
    const meBody = done.json<MeResponse>();
    expect(meBody).toMatchObject({ authenticated: true, needs_2fa_setup: false, user: { username: 'alice', totp_enabled: true, has_password: true } });
    expect(meBody.reauth_until).toBe(new Date(ctx.clock.now.getTime() + 10 * 60_000).toISOString());
    const cookie = done.cookies.find((c) => c.name === 'fw_session')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 90 * 24 * 3600 });
    expect(cookie.secure).toBeFalsy();
    const session = get<Record<string, unknown>>(ctx.db, 'SELECT * FROM auth_sessions');
    expect(session).toMatchObject({ id: sha256Hex(cookie.value), user_id: alice.id, auth_method: 'password_totp', restricted: 0 });
    expect(get(ctx.db, 'SELECT * FROM login_tickets')).toBeUndefined(); // ticket consommé
    expect(get<{ last_login_at: string }>(ctx.db, 'SELECT last_login_at FROM users WHERE id = ?', alice.id)!.last_login_at).toBe(
      ctx.clock.now.toISOString(),
    );
    const events = all<{ event: string; details: string }>(ctx.db, 'SELECT event, details FROM audit_log ORDER BY id');
    expect(events).toEqual([{ event: 'login_success', details: '{"method":"password_totp"}' }]);
  });

  it('anti-énumération : compte inconnu, mot de passe faux, compte désactivé ou sans mot de passe → même réponse', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    await createAccount(ctx, { username: 'denis', status: 'disabled' });
    await createAccount(ctx, { username: 'passkeyseule', password: null });
    const attempts = [
      { username: 'inconnu', password: alice.password },
      { username: 'alice', password: 'mauvais-mot-de-passe' },
      { username: 'denis', password: STRONG_PASSWORD },
      { username: 'passkeyseule', password: STRONG_PASSWORD },
      { username: '<script>', password: 'x' },
    ];
    const bodies = new Set<string>();
    for (const [i, a] of attempts.entries()) {
      const res = await post(ctx, '/api/auth/login', a, { ip: `198.51.100.${i}` });
      expect(res.statusCode).toBe(401);
      expect(res.cookies).toHaveLength(0);
      bodies.add(res.body);
    }
    expect([...bodies]).toEqual([JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Identifiants incorrects.' } })]);
    // Journal : échecs enregistrés, jamais le nom saisi pour un compte inconnu ni le mot de passe.
    const failures = all<{ user_id: number | null; username: string | null; details: string }>(
      ctx.db,
      "SELECT user_id, username, details FROM audit_log WHERE event = 'login_failure'",
    );
    expect(failures).toHaveLength(5);
    expect(failures[0]).toEqual({ user_id: null, username: null, details: '{"method":"password"}' });
    expect(JSON.stringify(failures)).not.toContain(STRONG_PASSWORD);
    expect(JSON.stringify(failures)).not.toContain('inconnu');
  });

  it('anti-énumération : le calcul scrypt est effectué aussi pour un compte inconnu', async () => {
    const hasher = new PasswordHasher(TEST_SCRYPT_COST);
    const calls: Array<string | null> = [];
    const verify = hasher.verify.bind(hasher);
    hasher.verify = async (pw, stored) => {
      calls.push(stored);
      return verify(pw, stored);
    };
    ctx = await makeApp({}, { passwords: hasher });
    await post(ctx, '/api/auth/login', { username: 'inconnu', password: 'peu importe' });
    expect(calls).toEqual([null]);
  });

  it('code de secours : connexion, usage unique, journalisé', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const codes = regenerateRecoveryCodes(ctx.db, ctx.config.encryptionKey, alice.id, ctx.clock.now.toISOString());
    const ticket = await passwordStep(ctx, alice);
    const res = await post(ctx, '/api/auth/login/totp', { ticket, recovery_code: codes[0]!.toLowerCase() });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>().user.recovery_codes_left).toBe(9);
    expect(get(ctx.db, "SELECT auth_method FROM auth_sessions")).toEqual({ auth_method: 'password_recovery' });
    const ticket2 = await passwordStep(ctx, alice);
    const reuse = await post(ctx, '/api/auth/login/totp', { ticket: ticket2, recovery_code: codes[0] });
    expect(reuse.statusCode).toBe(401);
    expect(errorOf(reuse)).toEqual({ code: 'UNAUTHORIZED', message: 'Code incorrect.', key: 'code_incorrect' });
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'recovery_code_used'")).toHaveLength(1);
  });

  it('TOTP : rejeu du même code refusé, code suivant accepté', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const code = totpCode(ctx, alice.totpSecret!);
    await loginFull(ctx, alice);
    const ticket = await passwordStep(ctx, alice);
    const replay = await post(ctx, '/api/auth/login/totp', { ticket, code });
    expect(replay.statusCode).toBe(401);
    // Code d'un pas plus ancien (dans la fenêtre ±1) : refusé lui aussi (pas déjà dépassé).
    const older = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!, -1) });
    expect(older.statusCode).toBe(401);
    advance(ctx, 30_000);
    const next = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) });
    expect(next.statusCode, next.body).toBe(200);
  });

  it('ticket : expiré après 5 min, lié à l’IP, invalidé après 5 codes faux', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const t1 = await passwordStep(ctx, alice);
    advance(ctx, 5 * 60_000 + 1);
    const expired = await post(ctx, '/api/auth/login/totp', { ticket: t1, code: totpCode(ctx, alice.totpSecret!) });
    expect(expired.statusCode).toBe(401);
    expect(errorOf(expired).message).toMatch(/expirée/);

    const t2 = await passwordStep(ctx, alice, '203.0.113.7');
    const otherIp = await post(ctx, '/api/auth/login/totp', { ticket: t2, code: totpCode(ctx, alice.totpSecret!) }, { ip: '203.0.113.8' });
    expect(otherIp.statusCode).toBe(401);
    expect(errorOf(otherIp).message).toMatch(/expirée/);

    const t3 = await passwordStep(ctx, alice, '203.0.113.9');
    for (let i = 0; i < 5; i++) {
      expect((await post(ctx, '/api/auth/login/totp', { ticket: t3, code: '000000' }, { ip: '203.0.113.9' })).statusCode).toBe(401);
    }
    advance(ctx, 16 * 60_000); // délai du compte écoulé
    const after = await post(ctx, '/api/auth/login/totp', { ticket: t3, code: totpCode(ctx, alice.totpSecret!) }, { ip: '203.0.113.9' });
    expect(errorOf(after).message).toMatch(/expirée/);
  });

  it('validation stricte : champs inconnus refusés, un seul second facteur', async () => {
    ctx = await makeApp();
    const bad = await post(ctx, '/api/auth/login', { username: 'a', password: 'b', role: 'admin' });
    expect(bad.statusCode).toBe(400);
    expect(errorOf(bad).code).toBe('VALIDATION');
    const both = await post(ctx, '/api/auth/login/totp', { ticket: 'x', code: '123456', recovery_code: 'ABCD-EFGH' });
    expect(both.statusCode).toBe(400);
    const json = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', headers: { 'content-type': 'application/json' }, payload: '{' });
    expect(json.statusCode).toBe(400);
  });

  it('user sans 2FA (facultative) → session pleine, méthode « password », mode sensible ouvert', async () => {
    ctx = await makeApp();
    const lou = await createAccount(ctx, { username: 'lou', totp: false });
    const res = await post(ctx, '/api/auth/login', { username: 'lou', password: lou.password });
    expect(res.statusCode).toBe(200);
    const body = res.json<LoginResponse>();
    expect(body).toMatchObject({ status: 'ok', me: { needs_2fa_setup: false } });
    const cookie = sessionCookie(res);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } })).statusCode).toBe(200);
    expect(get(ctx.db, 'SELECT auth_method, restricted FROM auth_sessions')).toEqual({ auth_method: 'password', restricted: 0 });
    // Réauthentification par mot de passe seul (aucun code à fournir).
    const re = await post(ctx, '/api/auth/reauth', { password: lou.password }, { cookie });
    expect(re.statusCode, re.body).toBe(200);
    const rotated = sessionCookie(re);
    expect((await post(ctx, '/api/auth/reauth', { password: lou.password, code: '123456' }, { cookie: rotated })).statusCode).toBe(400);
  });

  it('admin : mot de passe sans 2FA → session restreinte (configuration de la 2FA uniquement)', async () => {
    ctx = await makeApp();
    const bea = await createAccount(ctx, { username: 'bea', totp: false, role: 'admin' });
    const res = await post(ctx, '/api/auth/login', { username: 'bea', password: bea.password });
    expect(res.statusCode).toBe(200);
    const body = res.json<LoginResponse>();
    expect(body).toMatchObject({ status: 'ok', me: { needs_2fa_setup: true, reauth_until: null } });
    const cookie = sessionCookie(res);
    const call = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: object) =>
      ctx.app.inject({ method, url, cookies: { fw_session: cookie }, ...(payload ? { payload } : {}) });
    // Permis : /me, /account, configuration TOTP / passkey, déconnexion.
    expect((await call('GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call('GET', '/api/account')).statusCode).toBe(200);
    expect((await call('POST', '/api/account/totp/setup', {})).statusCode).toBe(200);
    expect((await call('POST', '/api/account/passkeys/options', {})).statusCode).toBe(200);
    // Refusé : tout le reste.
    for (const [method, url] of [
      ['GET', '/api/profile'],
      ['GET', '/api/diary/2026-12-01'],
      ['PUT', '/api/account'],
      ['GET', '/api/account/sessions'],
      ['GET', '/api/account/export'],
      ['POST', '/api/auth/reauth'],
      ['GET', '/media/exercises/x/0.jpg'],
    ] as const) {
      const r = await call(method, url, method === 'GET' ? undefined : {});
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(errorOf(r).code).toBe('FORBIDDEN');
    }
    expect((await call('POST', '/api/auth/logout', {})).statusCode).toBe(200);
  });
});

describe('limitation des tentatives (persistée)', () => {
  it('par IP : 5 échecs / 15 min → 429 + Retry-After, autre IP non bloquée, levée après la fenêtre', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    for (let i = 0; i < 5; i++) {
      // Noms différents : seule la limite par IP s'applique.
      expect((await post(ctx, '/api/auth/login', { username: `x${i}`, password: 'faux' }, { ip: '10.9.0.1' })).statusCode).toBe(401);
    }
    const blocked = await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '10.9.0.1' });
    expect(blocked.statusCode).toBe(429);
    expect(errorOf(blocked)).toMatchObject({ code: 'RATE_LIMITED', message: 'Trop de tentatives. Réessayez dans 15 minutes.' });
    expect(blocked.headers['retry-after']).toBe(String(15 * 60));
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '10.9.0.2' })).statusCode).toBe(200);
    advance(ctx, 15 * 60_000);
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '10.9.0.1' })).statusCode).toBe(200);
  });

  it('par compte : délai progressif après 5 échecs (1 s, 2 s, 4 s…), même pour un compte inexistant', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    for (const name of ['alice', 'fantome']) {
      for (let i = 0; i < 5; i++) {
        expect((await post(ctx, '/api/auth/login', { username: name, password: 'faux' }, { ip: `10.8.${i}.1` })).statusCode).toBe(401);
      }
      const r = await post(ctx, '/api/auth/login', { username: name, password: 'faux' }, { ip: '10.8.9.9' });
      expect(r.statusCode, name).toBe(429);
      expect(r.headers['retry-after']).toBe('1');
    }
    advance(ctx, 1000);
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: 'faux' }, { ip: '10.8.10.1' })).statusCode).toBe(401);
    const r2 = await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '10.8.10.2' });
    expect(r2.statusCode).toBe(429);
    expect(r2.headers['retry-after']).toBe('2');
    advance(ctx, 2000);
    // Connexion réussie (mot de passe + TOTP) : délai du compte levé.
    const ticket = await passwordStep(ctx, alice, '10.8.11.1');
    expect((await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) }, { ip: '10.8.11.1' })).statusCode).toBe(200);
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: 'faux' }, { ip: '10.8.12.1' })).statusCode).toBe(401);
  });

  it('délai progressif plafonné à 15 minutes', async () => {
    ctx = await makeApp();
    const now = ctx.clock.now.getTime();
    for (let i = 0; i < 30; i++) {
      run(ctx.db, "INSERT INTO auth_failures (kind, ip, account, at) VALUES ('login', ?, 'alice', ?)", `10.7.${i}.1`, new Date(now - 1000).toISOString());
    }
    const r = await post(ctx, '/api/auth/login', { username: 'alice', password: 'x' }, { ip: '10.6.0.1' });
    expect(r.statusCode).toBe(429);
    expect(Number(r.headers['retry-after'])).toBe(15 * 60 - 1);
  });

  it('globale : 50 échecs / 15 min toutes IP confondues → 429 pour tous', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    for (let i = 0; i < 50; i++) {
      expect((await post(ctx, '/api/auth/login', { username: `u${i}`, password: 'faux' }, { ip: `192.0.2.${i}` })).statusCode).toBe(401);
    }
    const blocked = await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '192.0.2.200' });
    expect(blocked.statusCode).toBe(429);
    advance(ctx, 15 * 60_000);
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: alice.password }, { ip: '192.0.2.201' })).statusCode).toBe(200);
  });

  it('TOTP : codes faux comptés (IP et compte)', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const ticket = await passwordStep(ctx, alice, '10.5.0.1');
    for (let i = 0; i < 4; i++) {
      expect((await post(ctx, '/api/auth/login/totp', { ticket, code: '000000' }, { ip: '10.5.0.1' })).statusCode).toBe(401);
    }
    // 5e échec de l'IP : bloquée, même avec le bon code.
    expect((await post(ctx, '/api/auth/login/totp', { ticket, code: '111111' }, { ip: '10.5.0.1' })).statusCode).toBe(401);
    const blocked = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) }, { ip: '10.5.0.1' });
    expect(blocked.statusCode).toBe(429);
  });

  it('persistance : la limitation survit au redémarrage de l’application', async () => {
    ctx = await makeApp();
    for (let i = 0; i < 5; i++) await post(ctx, '/api/auth/login', { username: `x${i}`, password: 'faux' }, { ip: '10.4.0.1' });
    await ctx.app.close();
    const restarted = await buildApp({
      config: ctx.config,
      db: ctx.db,
      now: () => ctx.clock.now,
      passwords: new PasswordHasher(TEST_SCRYPT_COST),
    });
    ctx = { ...ctx, app: restarted };
    const res = await restarted.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-fw-requested-with': 'fitwebapp', 'cf-connecting-ip': '10.4.0.1' },
      payload: { username: 'y', password: 'faux' },
    });
    expect(res.statusCode).toBe(429);
  });

  it('IP cliente : CF-Connecting-IP ignoré si la connexion ne vient pas d’un proxy de confiance', async () => {
    ctx = await makeApp();
    for (let i = 0; i < 5; i++) {
      const r = await ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '203.0.113.50',
        headers: { 'cf-connecting-ip': `198.51.100.${i}`, 'x-forwarded-for': `198.51.100.${i}` },
        payload: { username: `x${i}`, password: 'faux' },
      });
      expect(r.statusCode).toBe(401);
    }
    expect(all(ctx.db, 'SELECT DISTINCT ip FROM auth_failures')).toEqual([{ ip: '203.0.113.50' }]);
    const r = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '203.0.113.50',
      headers: { 'cf-connecting-ip': '198.51.100.99' },
      payload: { username: 'z', password: 'faux' },
    });
    expect(r.statusCode).toBe(429);
  });
});

describe('sessions', () => {
  it('routes publiques déclarées = routes publiques attendues', async () => {
    ctx = await makeApp();
    await ctx.app.ready();
    const routes = new Set(registeredRoutes(ctx.app).map((r) => r.path));
    for (const p of PUBLIC_ROUTES) expect(routes.has(p), p).toBe(true);
    expect([...PUBLIC_ROUTES].sort()).toEqual(
      [
        '/api/health',
        '/api/health/ready',
        '/api/auth/login',
        '/api/auth/login/totp',
        '/api/auth/passkey/login/options',
        '/api/auth/passkey/login/verify',
        '/api/invitations/:token',
        '/api/invitations/accept',
        '/api/reset/:token',
        '/api/reset/accept',
        '/api/public/config',
        '/api/auth/signup',
        '/api/auth/email/verify',
        '/api/auth/password/forgot',
        '/api/auth/password/reset',
        '/api/webhooks/stripe',
        // Phase 21 : Raccourcis iPhone (jeton personnel, jamais de cookie).
        '/api/shortcuts/water',
        '/api/shortcuts/weight',
        '/api/shortcuts/steps',
        '/api/shortcuts/wellbeing',
      ].sort(),
    );
  });

  it('cookie __Host-fw_session (Secure) si PUBLIC_URL est en HTTPS ; fw_session ignoré', async () => {
    ctx = await makeApp({ publicUrl: 'https://fit.example.ch', allowedOrigins: ['https://fit.example.ch'] });
    const alice = await createAccount(ctx, { username: 'alice' });
    const ticket = await passwordStep(ctx, alice);
    const res = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) });
    const cookie = res.cookies.find((c) => c.name === '__Host-fw_session')!;
    expect(cookie).toMatchObject({ secure: true, httpOnly: true, path: '/', sameSite: 'Lax' });
    expect(cookie.domain).toBeUndefined();
    expect(res.cookies.find((c) => c.name === 'fw_session')).toBeUndefined();
    const ok = await ctx.app.inject({ url: '/api/auth/me', cookies: { '__Host-fw_session': cookie.value } });
    expect(ok.statusCode).toBe(200);
    const legacy = await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie.value } });
    expect(legacy.statusCode).toBe(401);
  });

  it('requête HTTPS via un proxy de confiance (X-Forwarded-Proto) : cookie Secure et HSTS ; ignoré sinon', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const ticket = await passwordStep(ctx, alice);
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login/totp',
      headers: { 'x-forwarded-proto': 'https' },
      payload: { ticket, code: totpCode(ctx, alice.totpSecret!) },
    });
    expect(res.cookies.find((c) => c.name === '__Host-fw_session')!.secure).toBe(true);
    expect(res.headers['strict-transport-security']).toBe('max-age=31536000; includeSubDomains');
    const direct = await ctx.app.inject({ url: '/api/health', remoteAddress: '203.0.113.1', headers: { 'x-forwarded-proto': 'https' } });
    expect(direct.headers['strict-transport-security']).toBeUndefined();
  });

  it('rotation : une nouvelle connexion remplace la session présentée ; déconnexion ; révocation', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const first = await loginFull(ctx, alice);
    advance(ctx, 30_000);
    const ticket = await passwordStep(ctx, alice);
    const res = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, alice.totpSecret!) }, { cookie: first });
    const second = sessionCookie(res);
    expect(second).not.toBe(first);
    expect((await me(first)).statusCode).toBe(401); // ancienne session supprimée
    expect((await me(second)).statusCode).toBe(200);
    const out = await post(ctx, '/api/auth/logout', {}, { cookie: second });
    expect(out.statusCode).toBe(200);
    expect(out.cookies.find((c) => c.name === 'fw_session')!.value).toBe('');
    expect((await me(second)).statusCode).toBe(401);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'logout'")).toHaveLength(1);
  });

  it('expiration : inactivité 30 jours (prolongée au plus une fois par jour), absolue 90 jours', async () => {
    ctx = await makeApp();
    const start = ctx.clock.now.getTime();
    const token = await createUserWithSession(ctx.app, { username: 'eve' });
    const idle = () => get<{ idle_expires_at: string }>(ctx.db, 'SELECT idle_expires_at FROM auth_sessions')!.idle_expires_at;
    const initial = idle();
    ctx.clock.now = new Date(start + 12 * 60 * 60 * 1000);
    expect((await me(token)).statusCode).toBe(200);
    expect(idle()).toBe(initial);
    for (const d of [20, 40, 60, 80]) {
      ctx.clock.now = new Date(start + d * DAY);
      expect((await me(token)).statusCode, `jour ${d}`).toBe(200);
    }
    expect(idle()).toBe(new Date(start + 90 * DAY).toISOString());
    ctx.clock.now = new Date(start + 90 * DAY + 1000);
    expect((await me(token)).statusCode).toBe(401);
    const other = await createUserWithSession(ctx.app, { username: 'fred' });
    advance(ctx, 31 * DAY);
    expect((await me(other)).statusCode).toBe(401);
  });

  it('compte désactivé ou supprimé : sessions refusées ; rôle relu en base à chaque requête', async () => {
    ctx = await makeApp();
    const token = await createUserWithSession(ctx.app, { username: 'carole' });
    expect((await me(token)).json<MeResponse>().user.role).toBe('user');
    run(ctx.db, "UPDATE users SET role = 'admin' WHERE username = 'carole'");
    expect((await me(token)).json<MeResponse>().user.role).toBe('admin');
    run(ctx.db, "UPDATE users SET status = 'disabled' WHERE username = 'carole'");
    expect((await me(token)).statusCode).toBe(401);
    run(ctx.db, "DELETE FROM users WHERE username = 'carole'");
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM auth_sessions')!.n).toBe(0);
  });

  it('routes protégées : 401 sans session (y compris chemins encodés et /media), 404 avec session', async () => {
    ctx = await makeApp();
    for (const url of ['/api/auth/me', '/api/inexistant', '/%61pi/profile', '/%6Dedia/exercises/x/0.jpg', '/media%2fexercises/x/0.jpg']) {
      expect((await ctx.app.inject({ url })).statusCode, url).toBe(401);
    }
    const token = await createUserWithSession(ctx.app);
    const res = await ctx.app.inject({ url: '/api/inexistant', cookies: { fw_session: token } });
    expect(res.statusCode).toBe(404);
    expect((await ctx.app.inject({ url: '/%61pi/profile', cookies: { fw_session: token } })).statusCode).toBe(200);
  });
});

describe('réauthentification (mode sensible, 10 min)', () => {
  it('mot de passe + TOTP : rotation du jeton, reauth_until ; sans réauth → 403 REAUTH_REQUIRED', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const cookie = await loginFull(ctx, alice);
    advance(ctx, 10 * 60_000 + 1); // mode sensible de la connexion expiré
    const exp = await ctx.app.inject({ url: '/api/account/export', cookies: { fw_session: cookie } });
    expect(exp.statusCode).toBe(403);
    expect(errorOf(exp)).toEqual({ code: 'REAUTH_REQUIRED', message: 'Confirmez votre identité pour effectuer cette action.', key: 'reauth_required' });

    const wrong = await post(ctx, '/api/auth/reauth', { password: 'faux-mot-de-passe', code: totpCode(ctx, alice.totpSecret!) }, { cookie });
    expect(wrong.statusCode).toBe(401);
    const noCode = await post(ctx, '/api/auth/reauth', { password: alice.password }, { cookie });
    expect(noCode.statusCode).toBe(400);
    const res = await post(ctx, '/api/auth/reauth', { password: alice.password, code: totpCode(ctx, alice.totpSecret!) }, { cookie });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>().reauth_until).toBe(new Date(ctx.clock.now.getTime() + 10 * 60_000).toISOString());
    const rotated = sessionCookie(res);
    expect(rotated).not.toBe(cookie);
    expect((await me(cookie)).statusCode).toBe(401);
    expect((await ctx.app.inject({ url: '/api/account/export', cookies: { fw_session: rotated } })).statusCode).toBe(200);
    advance(ctx, 10 * 60_000);
    expect((await ctx.app.inject({ url: '/api/account/export', cookies: { fw_session: rotated } })).statusCode).toBe(403);
  });

  it('compte sans TOTP : mot de passe seul refusé, code de secours accepté ; limitation', async () => {
    ctx = await makeApp();
    const bob = await createAccount(ctx, { username: 'bob', totp: false });
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('k', ?, x'00', 'iPhone', 'x')", bob.id);
    const codes = regenerateRecoveryCodes(ctx.db, ctx.config.encryptionKey, bob.id, 'x');
    const bobCookie = createSession(ctx.db, ctx.clock.now, { userId: bob.id, authMethod: 'passkey' });
    expect((await post(ctx, '/api/auth/reauth', { password: bob.password }, { cookie: bobCookie })).statusCode).toBe(400);
    expect((await post(ctx, '/api/auth/reauth', { password: bob.password, code: '123456' }, { cookie: bobCookie })).statusCode).toBe(400);
    const ok = await post(ctx, '/api/auth/reauth', { password: bob.password, recovery_code: codes[0] }, { cookie: bobCookie });
    expect(ok.statusCode, ok.body).toBe(200);
    const c2 = sessionCookie(ok);
    for (let i = 0; i < 5; i++) {
      expect((await post(ctx, '/api/auth/reauth', { password: 'faux', recovery_code: codes[1] }, { cookie: c2 })).statusCode).toBe(401);
    }
    expect((await post(ctx, '/api/auth/reauth', { password: bob.password, recovery_code: codes[1] }, { cookie: c2 })).statusCode).toBe(429);
    expect(userIdByName(ctx.db, 'bob')).toBe(bob.id);
  });
});
