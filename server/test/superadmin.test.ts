/**
 * Phase 10 : super admin (rôle lu en base, 2FA obligatoire, réauthentification ; 404 pour tout autre rôle, routes
 * énumérées automatiquement), réglages, statistiques **agrégées sans donnée de santé**, configuration, comptes
 * (recherche, statut donateur, lien de réinitialisation par e-mail), codes d'invitation ; garde-fous des rôles sur
 * /api/admin/* (un admin ne peut ni créer ni modifier un super admin) ; 2FA obligatoire pour les admins.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminUser, InviteCodeInfo, MeResponse, PlatformHealth, PlatformSettings, PlatformStats, PublicConfig } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { createAccount, advance, errorOf, loginFull, post } from './auth.helpers';
import { request } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';
import { registeredRoutes } from './routes.helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

async function superadmin(username = 'patron') {
  const account = await createAccount(ctx, { username, role: 'superadmin', email: `${username}@example.ch` });
  const cookie = await loginFull(ctx, account);
  return { account, cookie, call: request(ctx.app, cookie) };
}

const concrete = (path: string) => path.replace(/:[a-zA-Z]+/g, '1');

describe('garde des routes /api/superadmin/*', () => {
  it('user et admin (même réauthentifiés, 2FA configurée) : 404 sur toutes les routes énumérées, rien n’est modifié', async () => {
    ctx = await makeApp();
    await ctx.app.ready();
    const routes = registeredRoutes(ctx.app).filter((r) => r.path.startsWith('/api/superadmin'));
    expect(routes.length).toBeGreaterThanOrEqual(9);
    const admin = await createAccount(ctx, { username: 'chef', role: 'admin' });
    const cookies = [await createUserWithSession(ctx.app, { username: 'simple', reauth: true }), await loginFull(ctx, admin)];
    const before = all(ctx.db, 'SELECT * FROM users');
    const failures: string[] = [];
    for (const cookie of cookies) {
      for (const r of routes) {
        const res = await ctx.app.inject({
          method: r.method as 'GET',
          url: concrete(r.path),
          cookies: { fw_session: cookie },
          ...(['GET', 'HEAD', 'DELETE'].includes(r.method) ? {} : { payload: { months: 24, uses: 5, expires_in_days: 3, signup_mode: 'open' } }),
        });
        if (res.statusCode !== 404) failures.push(`${r.method} ${r.path} → ${res.statusCode}`);
      }
    }
    expect(failures).toEqual([]);
    expect(all(ctx.db, 'SELECT * FROM users')).toEqual(before);
    expect(all(ctx.db, 'SELECT * FROM platform_settings')).toEqual([]);
  });

  it('super admin : réauthentification exigée (10 min), 2FA obligatoire (session restreinte), 401 sans session', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    expect((await call('GET', '/api/superadmin/stats')).statusCode).toBe(200);
    advance(ctx, 10 * 60_000 + 1);
    expect(errorOf(await call('GET', '/api/superadmin/stats')).code).toBe('REAUTH_REQUIRED');
    expect((await ctx.app.inject({ url: '/api/superadmin/stats' })).statusCode).toBe(401);
    // Super admin sans 2FA : session restreinte (configuration de la 2FA seulement), même réauthentifié.
    const no2fa = await createAccount(ctx, { username: 'sans2fa', role: 'superadmin', totp: false });
    const login = await post(ctx, '/api/auth/login', { username: 'sans2fa', password: no2fa.password });
    expect(login.json<{ me: MeResponse }>().me.needs_2fa_setup).toBe(true);
    const cookie = login.cookies.find((c) => c.name === 'fw_session')!.value;
    run(ctx.db, 'UPDATE auth_sessions SET reauth_at = ? WHERE user_id = ?', ctx.clock.now.toISOString(), no2fa.id);
    for (const url of ['/api/superadmin/stats', '/api/admin/users']) {
      const res = await ctx.app.inject({ url, cookies: { fw_session: cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
  });

  it('admin promu sans 2FA : restreint immédiatement (rôle et 2FA relus à chaque requête)', async () => {
    ctx = await makeApp();
    const u = await createAccount(ctx, { username: 'futur', totp: false });
    const login = await post(ctx, '/api/auth/login', { username: 'futur', password: u.password });
    const cookie = login.cookies.find((c) => c.name === 'fw_session')!.value;
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } })).statusCode).toBe(200);
    run(ctx.db, "UPDATE users SET role = 'admin' WHERE id = ?", u.id);
    const res = await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } });
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).message).toMatch(/obligatoire pour les comptes d’administration/);
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).json<MeResponse>().needs_2fa_setup).toBe(true);
  });
});

describe('garde-fous des rôles sur /api/admin/*', () => {
  it('le super admin accède à /api/admin/* ; un admin ne peut ni modifier, ni réinitialiser, ni supprimer un super admin, ni en créer', async () => {
    ctx = await makeApp();
    const boss = await superadmin();
    expect((await boss.call('GET', '/api/admin/users')).statusCode).toBe(200);
    const admin = await createAccount(ctx, { username: 'chef', role: 'admin' });
    const call = request(ctx.app, await loginFull(ctx, admin));
    const list = (await call('GET', '/api/admin/users')).json<AdminUser[]>();
    expect(list.find((u) => u.id === boss.account.id)?.role).toBe('superadmin');
    for (const [method, url, payload] of [
      ['PATCH', `/api/admin/users/${boss.account.id}`, { status: 'disabled' }],
      ['POST', `/api/admin/users/${boss.account.id}/reset`, { remove_2fa: true }],
      ['DELETE', `/api/admin/users/${boss.account.id}`, undefined],
    ] as const) {
      const res = await call(method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    const bob = await createAccount(ctx, { username: 'bob' });
    expect((await call('PATCH', `/api/admin/users/${bob.id}`, { role: 'superadmin' })).statusCode).toBe(400);
    expect((await call('POST', '/api/admin/invitations', { role: 'superadmin' })).statusCode).toBe(400);
    expect(get(ctx.db, 'SELECT role, status FROM users WHERE id = ?', boss.account.id)).toEqual({ role: 'superadmin', status: 'active' });
    // Le dernier super admin actif ne peut pas être désactivé (même par un super admin).
    const other = await superadmin('second');
    expect((await other.call('PATCH', `/api/admin/users/${boss.account.id}`, { status: 'disabled' })).statusCode).toBe(200);
    const last = await other.call('PATCH', `/api/admin/users/${boss.account.id}`, { status: 'active' });
    expect(last.statusCode).toBe(200);
    run(ctx.db, "UPDATE users SET role = 'admin' WHERE id = ?", boss.account.id);
    // « second » est maintenant le seul super admin : sa suppression par lui-même est refusée.
    const self = await other.call('DELETE', '/api/account');
    expect(self.statusCode).toBe(409);
  });
});

describe('réglages de la plateforme', () => {
  it('GET/PUT : validation stricte, audit, effet sur la configuration publique', async () => {
    ctx = await makeApp({ donationLinks: [{ kind: 'twint', url: 'https://twint.example.ch', label: 'TWINT' }] });
    const { call } = await superadmin();
    const s = (await call('GET', '/api/superadmin/settings')).json<PlatformSettings>();
    expect(s).toEqual({
      signup_mode: 'open',
      ai_enabled: true,
      ai_free_enabled: true,
      ai_monthly_budget_chf: 30,
      quotas: {
        free: { photo: { limit: 3, period: 'week' }, program: { limit: 1, period: 'month' } },
        supporter: { photo: { limit: 5, period: 'day' }, program: { limit: 4, period: 'month' } },
      },
      donation_links: [{ kind: 'twint', url: 'https://twint.example.ch', label: 'TWINT' }],
      supporter_months: 3,
      hosting_cost_chf: 0,
    });
    const next = { ...s, signup_mode: 'invite_only' as const, ai_monthly_budget_chf: 20, donation_links: [] };
    const res = await call('PUT', '/api/superadmin/settings', next);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<PlatformSettings>()).toEqual(next);
    const pub = (await ctx.app.inject({ url: '/api/public/config' })).json<PublicConfig>();
    expect(pub).toMatchObject({ signup_mode: 'invite_only', donation_links: [] });
    for (const bad of [
      { ...s, signup_mode: 'libre' },
      { ...s, ai_monthly_budget_chf: -1 },
      { ...s, quotas: { ...s.quotas, free: { ...s.quotas.free, photo: { limit: 3, period: 'year' } } } },
      { ...s, donation_links: [{ kind: 'twint', url: 'http://pas-https.ch', label: 'X' }] },
      { ...s, donation_links: [{ kind: 'twint', url: 'https://ok.ch', label: '<script>' }] },
      { ...s, extra: true },
      { ...s, supporter_months: 0 },
      { ...s, supporter_months: 25 },
      { ...s, hosting_cost_chf: -1 },
      { signup_mode: 'open' },
    ]) {
      expect((await call('PUT', '/api/superadmin/settings', bad)).statusCode, JSON.stringify(bad).slice(0, 80)).toBe(400);
    }
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'platform_settings_changed'")).toHaveLength(1);
  });
});

describe('statistiques et configuration', () => {
  it('statistiques agrégées uniquement : aucun nom, e-mail ni donnée de santé individuelle', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    // Un utilisateur avec des données de santé reconnaissables.
    const alice = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice-sante' }));
    await alice('PUT', '/api/profile', {
      sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 61.3, activity_level: 'light',
      goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto',
    });
    await alice('POST', '/api/weights', { date: '2026-11-30', weight_kg: 87.65, note: 'Zorglub' });
    run(ctx.db, "INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (NULL, 'photo', 'claude-haiku-5-5', 1000000, 1000000, ?)", ctx.clock.now.toISOString());
    run(ctx.db, "UPDATE users SET supporter_until = '2027-03-01T00:00:00.000Z' WHERE username = 'alice-sante'");
    const res = await call('GET', '/api/superadmin/stats');
    expect(res.statusCode).toBe(200);
    const stats = res.json<PlatformStats>();
    expect(Object.keys(stats).sort()).toEqual(
      ['ai_budget_chf', 'ai_calls_month', 'ai_cost_month_chf', 'db_size_mb', 'emails_sent_month', 'signups_by_day', 'supporters_active', 'users_active_30d', 'users_active_7d', 'users_total'].sort(),
    );
    expect(stats).toMatchObject({ users_total: 3, supporters_active: 1, ai_budget_chf: 30, ai_calls_month: { photo: 1, program: 0 } });
    expect(stats.ai_cost_month_chf).toBeCloseTo(0.54, 2); // (0,10 + 0,50) USD × 0,9
    expect(stats.signups_by_day).toHaveLength(30);
    expect(stats.signups_by_day.at(-1)).toEqual({ date: '2026-12-01', count: 2 }); // compte n° 1 : créé par la migration (date réelle)
    // Aucune donnée individuelle ni de santé.
    for (const forbidden of ['alice', 'patron', '@', '61.3', '87.65', 'Zorglub', 'weight', 'kcal', 'profile', 'birth']) {
      expect(res.body, forbidden).not.toContain(forbidden);
    }
  });

  it('configuration : services actifs ou manquants (mode « amis » sans Resend, Turnstile ni dons)', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    const h = (await call('GET', '/api/superadmin/health')).json<PlatformHealth>();
    expect(Object.keys(h).sort()).toEqual(['ai', 'backups', 'cloudflare_access', 'donations', 'emails', 'turnstile']);
    expect(h.emails).toMatchObject({ ok: false, message: expect.stringContaining('RESEND_API_KEY') as string });
    expect(h.turnstile.ok).toBe(false);
    expect(h.donations).toMatchObject({ ok: false, message: expect.stringContaining('bientôt disponible') as string });
    expect(h.ai.ok).toBe(false);
    expect(h.cloudflare_access.ok).toBe(true);
    await ctx.app.close();
    ctx = await makeApp({ resendApiKey: 're_x', turnstile: { siteKey: 'a', secretKey: 'b' } });
    const h2 = (await (await superadmin()).call('GET', '/api/superadmin/health')).json<PlatformHealth>();
    expect(h2.emails.ok).toBe(true);
    expect(h2.turnstile.ok).toBe(true);
    expect(JSON.stringify(h2)).not.toContain('re_x');
  });
});

describe('comptes', () => {
  it('recherche par e-mail ou nom, filtres rôle / statut / soutien, pagination', async () => {
    ctx = await makeApp();
    const { call } = await superadmin();
    await createAccount(ctx, { username: 'marie', email: 'marie.curie@example.ch' });
    await createAccount(ctx, { username: 'pierre', email: 'pierre@example.ch', status: 'disabled' });
    const q = async (qs: string) => (await call('GET', `/api/superadmin/users?${qs}`)).json<AdminUser[]>().map((u) => u.username);
    expect(await q('q=curie')).toEqual(['marie']);
    expect(await q('q=PIERRE')).toEqual(['pierre']);
    expect(await q('q=%25')).toEqual([]); // joker échappé
    expect(await q('status=disabled')).toEqual(['pierre']);
    expect(await q('role=superadmin')).toEqual(['patron', 'admin']); // « admin » : compte n° 1 promu par la migration 009
    const all3 = (await call('GET', '/api/superadmin/users')).json<AdminUser[]>();
    expect(all3[0]).toHaveProperty('email');
    expect(all3[0]).toHaveProperty('supporter_until');
    expect(JSON.stringify(all3)).not.toMatch(/password_hash|totp_secret|scrypt/);
    const page = (await call('GET', `/api/superadmin/users?before=${all3[0]!.id}&limit=1`)).json<AdminUser[]>();
    expect(page).toHaveLength(1);
    expect(page[0]!.id).toBeLessThan(all3[0]!.id);
    expect((await call('GET', '/api/superadmin/users?role=root')).statusCode).toBe(400);
  });

  it('statut donateur : 0–24 mois, prolongation, retrait, palier IA « supporter », audit', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk-test' }, { claude: {} as never });
    const { call } = await superadmin();
    const u = await createAccount(ctx, { username: 'donatrice' });
    const set = (months: number) => call('POST', `/api/superadmin/users/${u.id}/supporter`, { months });
    const r1 = await set(3);
    expect(r1.statusCode, r1.body).toBe(200);
    expect(r1.json<AdminUser>().supporter_until).toBe('2027-03-01T10:00:00.000Z');
    expect((await set(1)).json<AdminUser>().supporter_until).toBe('2027-04-01T10:00:00.000Z'); // prolonge
    const cookie = await loginFull(ctx, u);
    const me = (await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).json<MeResponse>();
    expect(me.user.supporter_until).toBe('2027-04-01T10:00:00.000Z');
    expect(me.ai_features.photo).toMatchObject({ tier: 'supporter', limit: 5, period: 'day' });
    expect((await set(0)).json<AdminUser>().supporter_until).toBeNull();
    for (const bad of [25, -1, 1.5]) expect((await set(bad)).statusCode).toBe(400);
    expect((await call('POST', '/api/superadmin/users/999999/supporter', { months: 1 })).statusCode).toBe(404);
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'supporter_changed' ORDER BY id").map((r) => JSON.parse((r as { details: string }).details).months)).toEqual([3, 1, 0]);
  });

  it('lien de réinitialisation par e-mail : 409 sans e-mails ou sans adresse ; envoyé (24 h) puis utilisable', async () => {
    ctx = await makeApp();
    let { call } = await superadmin();
    const u = await createAccount(ctx, { username: 'oubli', email: 'oubli@example.ch' });
    expect((await call('POST', `/api/superadmin/users/${u.id}/reset-email`, {})).statusCode).toBe(409);
    await ctx.app.close();
    ctx = await makeApp({ resendApiKey: 're_x' });
    ({ call } = await superadmin());
    const v = await createAccount(ctx, { username: 'oubli', email: 'oubli@example.ch' });
    const noMail = await createAccount(ctx, { username: 'sansmail' });
    expect((await call('POST', `/api/superadmin/users/${noMail.id}/reset-email`, {})).statusCode).toBe(409);
    expect((await call('POST', `/api/superadmin/users/${v.id}/reset-email`, {})).statusCode).toBe(204);
    const mail = ctx.mailer.sent.at(-1)!;
    expect(mail).toMatchObject({ to: 'oubli@example.ch', kind: 'reset' });
    expect(mail.text).toMatch(/demandée par l’administration/);
    advance(ctx, 23 * 3600_000);
    const token = ctx.mailer.lastToken('reset');
    const res = await post(ctx, '/api/auth/password/reset', { token, password: 'nouvelle phrase secrète' });
    expect(res.json()).toEqual({ status: 'password_reset' });
    ctx.mailer.fail = true;
    run(ctx.db, 'UPDATE auth_sessions SET reauth_at = ?', ctx.clock.now.toISOString());
    expect((await call('POST', `/api/superadmin/users/${v.id}/reset-email`, {})).statusCode).toBe(503);
  });
});

describe('codes d’invitation', () => {
  it('création (code affiché une fois), liste sans code, révocation, validation', async () => {
    ctx = await makeApp({ signupModeDefault: 'invite_only' });
    const { call } = await superadmin();
    const created = await call('POST', '/api/superadmin/invite-codes', { uses: 2, expires_in_days: 30 });
    expect(created.statusCode).toBe(201);
    const info = created.json<InviteCodeInfo>();
    expect(info).toMatchObject({ uses_total: 2, uses_left: 2, revoked: false, expires_at: '2026-12-31T10:00:00.000Z' });
    expect(info.code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(JSON.stringify(all(ctx.db, 'SELECT * FROM invite_codes'))).not.toContain(info.code!.replaceAll('-', ''));
    const list = (await call('GET', '/api/superadmin/invite-codes')).json<InviteCodeInfo[]>();
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('code');
    for (const bad of [{ uses: 0, expires_in_days: 1 }, { uses: 1, expires_in_days: 400 }, { uses: 1 }, { uses: 1, expires_in_days: 1, role: 'admin' }]) {
      expect((await call('POST', '/api/superadmin/invite-codes', bad)).statusCode).toBe(400);
    }
    expect((await call('DELETE', `/api/superadmin/invite-codes/${info.id}`)).statusCode).toBe(204);
    expect((await call('GET', '/api/superadmin/invite-codes')).json<InviteCodeInfo[]>()[0]!.revoked).toBe(true);
    const signup = await post(ctx, '/api/auth/signup', {
      email: 'x@example.ch', username: 'xavier', display_name: 'X', password: 'cheval-agrafe-correct-batterie',
      birth_year: 1990, accept_terms: true, consent_health_data: true, invite_code: info.code,
    });
    expect(signup.statusCode).toBe(400);
    expect((await call('DELETE', '/api/superadmin/invite-codes/999')).statusCode).toBe(404);
  });
});
