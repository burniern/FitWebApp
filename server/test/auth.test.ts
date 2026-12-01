import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, MeResponse } from '../../shared/types';
import { get, run } from '../src/db/index';
import { sha256Hex } from '../src/plugins/auth';
import { PASSWORD, createUserWithSession, login, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

const DAY = 24 * 60 * 60 * 1000;

describe('POST /api/auth/login', () => {
  it('connexion (temporaire, APP_PASSWORD) : session de l’utilisateur n° 1, cookie httpOnly 90 jours, jeton haché', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
    expect(res.statusCode).toBe(200);
    const me = res.json<MeResponse>();
    expect(me).toMatchObject({ authenticated: true, onboarded: false, needs_2fa_setup: false, reauth_until: null });
    expect(me.user).toMatchObject({ id: 1, username: 'admin', role: 'admin', has_password: false, totp_enabled: false });
    expect(me.ai).toEqual({ daily_limit: 40, used_today: 0, enabled: false });
    const cookie = res.cookies.find((c) => c.name === 'fw_session')!;
    expect(cookie.httpOnly).toBe(true);
    expect(cookie.sameSite).toBe('Lax');
    expect(cookie.path).toBe('/');
    expect(cookie.maxAge).toBe(90 * 24 * 3600);
    expect(cookie.secure).toBeFalsy();
    expect(cookie.value).toMatch(/^[\w-]{43}$/);
    const row = get<{ id: string; user_id: number; public_id: string; expires_at: string; idle_expires_at: string; auth_method: string; restricted: number }>(
      ctx.db,
      'SELECT id, user_id, public_id, expires_at, idle_expires_at, auth_method, restricted FROM auth_sessions',
    );
    expect(row?.id).toBe(sha256Hex(cookie.value));
    expect(row).toMatchObject({ user_id: 1, auth_method: 'app_password', restricted: 0 });
    expect(row?.public_id).toMatch(/^[\w-]{22}$/);
    expect(row?.public_id).not.toBe(row?.id);
    expect(row?.expires_at).toBe(new Date(ctx.clock.now.getTime() + 90 * DAY).toISOString());
    expect(row?.idle_expires_at).toBe(new Date(ctx.clock.now.getTime() + 30 * DAY).toISOString());
  });

  it('cookie Secure derrière un proxy HTTPS (X-Forwarded-Proto)', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'x-forwarded-proto': 'https' },
      payload: { password: PASSWORD },
    });
    expect(res.cookies.find((c) => c.name === 'fw_session')!.secure).toBe(true);
  });

  it('cookie Secure forcé par COOKIE_SECURE=true', async () => {
    ctx = await makeApp({ cookieSecure: 'true' });
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
    expect(res.cookies.find((c) => c.name === 'fw_session')!.secure).toBe(true);
  });

  it('mot de passe incorrect → 401 sans cookie', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'faux' } });
    expect(res.statusCode).toBe(401);
    expect(res.json<ApiError>().error).toEqual({ code: 'UNAUTHORIZED', message: 'Mot de passe incorrect.' });
    expect(res.cookies).toHaveLength(0);
  });

  it('corps invalide → 400 VALIDATION en français', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: {} });
    expect(res.statusCode).toBe(400);
    const body = res.json<ApiError>();
    expect(body.error.code).toBe('VALIDATION');
    expect(body.error.message).toContain('password');
  });

  it('JSON mal formé → 400 VALIDATION', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>().error.code).toBe('VALIDATION');
  });

  it('limitation : 5 échecs / 15 min par IP → 429 RATE_LIMITED, puis levée après la fenêtre', async () => {
    ctx = await makeApp();
    const attempt = (password: string, ip = '10.0.0.1') =>
      ctx.app.inject({ method: 'POST', url: '/api/auth/login', payload: { password }, remoteAddress: ip });
    for (let i = 0; i < 5; i++) expect((await attempt('faux')).statusCode).toBe(401);
    const blocked = await attempt(PASSWORD);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<ApiError>().error.code).toBe('RATE_LIMITED');
    expect(blocked.json<ApiError>().error.message).toContain('Réessayez dans 15 minutes');
    expect(Number(blocked.headers['retry-after'])).toBe(15 * 60);
    // une autre IP n'est pas bloquée
    expect((await attempt(PASSWORD, '10.0.0.2')).statusCode).toBe(200);
    // après 15 minutes, nouvel essai possible
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 15 * 60 * 1000);
    expect((await attempt(PASSWORD)).statusCode).toBe(200);
  });

  it('plafond global : 30 échecs / 15 min toutes IP confondues (X-Forwarded-For falsifié) → 429', async () => {
    ctx = await makeApp();
    const attempt = (password: string, i: number) =>
      ctx.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { password },
        headers: { 'x-forwarded-for': `203.0.113.${i}` },
      });
    for (let i = 0; i < 30; i++) expect((await attempt('faux', i)).statusCode).toBe(401);
    const blocked = await attempt(PASSWORD, 200);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<ApiError>().error.code).toBe('RATE_LIMITED');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 15 * 60 * 1000);
    expect((await attempt(PASSWORD, 201)).statusCode).toBe(200);
  });
});

describe('routes protégées', () => {
  it('401 sans cookie, 200 avec cookie', async () => {
    ctx = await makeApp();
    const anon = await ctx.app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(anon.statusCode).toBe(401);
    expect(anon.json<ApiError>().error.code).toBe('UNAUTHORIZED');

    const token = await login(ctx.app);
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect(me.statusCode).toBe(200);
    expect(me.json<MeResponse>()).toMatchObject({ authenticated: true, onboarded: false, user: { id: 1 } });
  });

  it('GET /api/auth/me : utilisateur de la session, rôle lu en base, quota IA', async () => {
    ctx = await makeApp({ aiDailyLimit: 12 });
    const token = await createUserWithSession(ctx.app, { username: 'Alice', role: 'user', restricted: true });
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect(me.statusCode).toBe(200);
    expect(me.json<MeResponse>()).toEqual({
      authenticated: true,
      user: {
        id: userIdByName(ctx.db, 'alice'),
        username: 'Alice',
        display_name: 'Alice',
        role: 'user',
        has_password: false,
        totp_enabled: false,
        passkey_count: 0,
        recovery_codes_left: 0,
        created_at: ctx.clock.now.toISOString(),
      },
      onboarded: false,
      needs_2fa_setup: true,
      reauth_until: null,
      ai: { daily_limit: 12, used_today: 0, enabled: false },
    });
    // Rôle modifié en base : pris en compte immédiatement ; limite IA propre à l'utilisateur.
    run(ctx.db, "UPDATE users SET role = 'admin', ai_daily_limit = 3 WHERE username = 'Alice'");
    const me2 = (await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } })).json<MeResponse>();
    expect(me2.user.role).toBe('admin');
    expect(me2.ai.daily_limit).toBe(3);
  });

  it('nom d’utilisateur unique sans tenir compte de la casse', async () => {
    ctx = await makeApp();
    await createUserWithSession(ctx.app, { username: 'bob' });
    await expect(createUserWithSession(ctx.app, { username: 'BOB' })).rejects.toThrow(/UNIQUE/);
  });

  it('utilisateur désactivé : sessions refusées (401)', async () => {
    ctx = await makeApp();
    const token = await createUserWithSession(ctx.app, { username: 'carole' });
    const me = () => ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect((await me()).statusCode).toBe(200);
    run(ctx.db, "UPDATE users SET status = 'disabled' WHERE username = 'carole'");
    expect((await me()).statusCode).toBe(401);
  });

  it('suppression d’un utilisateur : sessions supprimées en cascade', async () => {
    ctx = await makeApp();
    await createUserWithSession(ctx.app, { username: 'denis' });
    run(ctx.db, "DELETE FROM users WHERE username = 'denis'");
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM auth_sessions')!.n).toBe(0);
  });

  it('jeton inconnu ou session expirée → 401', async () => {
    ctx = await makeApp();
    const bad = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: 'inconnu' } });
    expect(bad.statusCode).toBe(401);
    const token = await login(ctx.app);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 31 * DAY);
    const expired = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect(expired.statusCode).toBe(401);
  });

  it('onboarded reflète le profil', async () => {
    ctx = await makeApp();
    const token = await login(ctx.app);
    run(ctx.db, "INSERT INTO profile (user_id, onboarded, targets_mode) VALUES (1, 1, 'auto')");
    const me = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect(me.json<MeResponse>().onboarded).toBe(true);
  });

  it('route API inconnue : 401 sans session, 404 NOT_FOUND avec session', async () => {
    ctx = await makeApp();
    expect((await ctx.app.inject({ method: 'GET', url: '/api/inexistant' })).statusCode).toBe(401);
    const token = await login(ctx.app);
    const res = await ctx.app.inject({ method: 'GET', url: '/api/inexistant', cookies: { fw_session: token } });
    expect(res.statusCode).toBe(404);
    expect(res.json<ApiError>().error).toEqual({ code: 'NOT_FOUND', message: 'Ressource introuvable.' });
  });

  it('inactivité : prolongée au plus une fois par jour (30 jours), expiration absolue à 90 jours', async () => {
    ctx = await makeApp();
    const start = ctx.clock.now.getTime();
    const token = await login(ctx.app);
    const idle = () => get<{ idle_expires_at: string }>(ctx.db, 'SELECT idle_expires_at FROM auth_sessions')!.idle_expires_at;
    const me = () => ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    const initial = idle();

    ctx.clock.now = new Date(start + 12 * 60 * 60 * 1000);
    const sameDay = await me();
    expect(sameDay.cookies).toHaveLength(0);
    expect(idle()).toBe(initial);

    ctx.clock.now = new Date(start + 25 * 60 * 60 * 1000);
    expect((await me()).statusCode).toBe(200);
    expect(idle()).toBe(new Date(ctx.clock.now.getTime() + 30 * DAY).toISOString());

    // Utilisation régulière (tous les 20 jours) : valide jusqu'à l'expiration absolue de 90 jours.
    for (const d of [20, 40, 60, 80]) {
      ctx.clock.now = new Date(start + d * DAY);
      expect((await me()).statusCode, `jour ${d}`).toBe(200);
    }
    expect(idle()).toBe(new Date(start + 90 * DAY).toISOString()); // bornée par l'expiration absolue
    ctx.clock.now = new Date(start + 90 * DAY + 1000);
    expect((await me()).statusCode).toBe(401);
  });

  it('/media/* exige la session', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/media/exercises/x/0.jpg' });
    expect(res.statusCode).toBe(401);
  });

  it('chemins encodés (%xx) : pas de contournement de la session', async () => {
    ctx = await makeApp();
    for (const url of ['/%61pi/profile', '/%61%70%69/auth/me', '/%6Dedia/exercises/x/0.jpg', '/media%2fexercises/x/0.jpg']) {
      const res = await ctx.app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(401);
    }
    const cookie = await login(ctx.app);
    const ok = await ctx.app.inject({ method: 'GET', url: '/%61pi/profile', cookies: { fw_session: cookie } });
    expect(ok.statusCode).toBe(200);
  });
});

describe('POST /api/auth/logout', () => {
  it('supprime la session et efface le cookie', async () => {
    ctx = await makeApp();
    const token = await login(ctx.app);
    const res = await ctx.app.inject({ method: 'POST', url: '/api/auth/logout', cookies: { fw_session: token } });
    expect(res.statusCode).toBe(200);
    const cleared = res.cookies.find((c) => c.name === 'fw_session')!;
    expect(cleared.value).toBe('');
    expect(get(ctx.db, 'SELECT id FROM auth_sessions')).toBeUndefined();
    const after = await ctx.app.inject({ method: 'GET', url: '/api/auth/me', cookies: { fw_session: token } });
    expect(after.statusCode).toBe(401);
  });
});
