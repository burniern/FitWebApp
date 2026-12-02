/**
 * Administration (docs/SECURITE.md §2, §5.2) : un non-admin reçoit 404 sur toutes les routes /api/admin/*
 * (énumérées automatiquement), réauthentification exigée, dernier admin protégé, invitations, réinitialisation,
 * désactivation, suppression, journal ; aucun schéma n'accepte de champ supplémentaire.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AdminUser, AuditEntry, InvitationInfo, InvitationPreview, MeResponse, ResetLinkResponse } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { createSession } from '../src/plugins/auth';
import { advance, createAccount, errorOf, loginFull, post } from './auth.helpers';
import { request } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';
import { registeredRoutes } from './routes.helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function admin(username = 'chef') {
  const account = await createAccount(ctx, { username, role: 'admin' });
  const cookie = await loginFull(ctx, account); // connexion complète : mode sensible pendant 10 min
  return { account, cookie, call: request(ctx.app, cookie) };
}

const concrete = (path: string) => path.replace(/:[a-zA-Z]+/g, '1');

describe('garde des routes admin', () => {
  it('un utilisateur (même réauthentifié) reçoit 404 sur toutes les routes /api/admin/*, rien n’est modifié', async () => {
    ctx = await makeApp();
    await ctx.app.ready();
    const routes = registeredRoutes(ctx.app).filter((r) => r.path.startsWith('/api/admin'));
    expect(routes.length).toBeGreaterThanOrEqual(9);
    const cookie = await createUserWithSession(ctx.app, { username: 'user', reauth: true });
    run(ctx.db, "UPDATE users SET status = 'active'");
    const before = all(ctx.db, 'SELECT * FROM users');
    const failures: string[] = [];
    for (const r of routes) {
      const res = await ctx.app.inject({
        method: r.method as 'GET',
        url: concrete(r.path),
        cookies: { fw_session: cookie },
        ...(r.method === 'GET' || r.method === 'HEAD' || r.method === 'DELETE' ? {} : { payload: { role: 'admin', status: 'active', remove_2fa: true } }),
      });
      if (res.statusCode !== 404) failures.push(`${r.method} ${r.path} → ${res.statusCode}`);
      if (r.method !== 'HEAD' && res.json<{ error: { code: string } }>().error.code !== 'NOT_FOUND') failures.push(`${r.method} ${r.path} : code`);
    }
    expect(failures).toEqual([]);
    expect(all(ctx.db, 'SELECT * FROM users')).toEqual(before);
    // Élévation par champ supplémentaire ignorée/refusée sur les routes non admin.
    const call = request(ctx.app, cookie);
    expect((await call('PUT', '/api/account', { display_name: 'X', role: 'admin' })).statusCode).toBe(400);
    expect((await call('GET', '/api/auth/me')).json<MeResponse>().user.role).toBe('user');
  });

  it('admin sans réauthentification récente → 403 REAUTH_REQUIRED ; 401 sans session', async () => {
    ctx = await makeApp();
    const { call } = await admin();
    expect((await call('GET', '/api/admin/users')).statusCode).toBe(200);
    advance(ctx, 10 * 60_000 + 1);
    const res = await call('GET', '/api/admin/users');
    expect(res.statusCode).toBe(403);
    expect(errorOf(res).code).toBe('REAUTH_REQUIRED');
    expect((await ctx.app.inject({ url: '/api/admin/users' })).statusCode).toBe(401);
  });

  it('le rôle est relu en base : admin rétrogradé → 404 immédiatement', async () => {
    ctx = await makeApp();
    const { account, call } = await admin();
    await createAccount(ctx, { username: 'autre', role: 'admin' });
    run(ctx.db, "UPDATE users SET role = 'user' WHERE id = ?", account.id);
    expect((await call('GET', '/api/admin/users')).statusCode).toBe(404);
  });
});

describe('comptes', () => {
  it('liste sans secret, avec statut, quota IA et dernière connexion', async () => {
    ctx = await makeApp();
    const { call } = await admin();
    await createAccount(ctx, { username: 'bob' });
    const users = (await call('GET', '/api/admin/users')).json<AdminUser[]>();
    expect(users.map((u) => u.username)).toEqual(['admin', 'chef', 'bob']);
    expect(users[1]).toMatchObject({ role: 'admin', status: 'active', totp_enabled: true, ai_daily_limit: null, ai_used_today: 0 });
    const body = JSON.stringify(users);
    expect(body).not.toMatch(/password_hash|totp_secret|scrypt\$|v1\./);
  });

  it('modification : désactivation (sessions révoquées), réactivation, rôle, quota IA, e-mail Access ; .strict()', async () => {
    ctx = await makeApp();
    const { call } = await admin();
    const bob = await createAccount(ctx, { username: 'bob' });
    const bobCookie = createSession(ctx.db, ctx.clock.now, { userId: bob.id, authMethod: 'passkey' });
    const off = await call('PATCH', `/api/admin/users/${bob.id}`, { status: 'disabled' });
    expect(off.json<AdminUser>().status).toBe('disabled');
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: bobCookie } })).statusCode).toBe(401);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM auth_sessions WHERE user_id = ?', bob.id)!.n).toBe(0);
    const on = await call('PATCH', `/api/admin/users/${bob.id}`, { status: 'active', role: 'admin', ai_daily_limit: 5, access_email: 'Bob@Example.ch' });
    expect(on.json<AdminUser>()).toMatchObject({ status: 'active', role: 'admin', ai_daily_limit: 5, access_email: 'bob@example.ch' });
    for (const bad of [{}, { username: 'x' }, { password_hash: 'x' }, { status: 'pending' }, { ai_daily_limit: -1 }, { access_email: 'pas-un-email' }]) {
      expect((await call('PATCH', `/api/admin/users/${bob.id}`, bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect((await call('PATCH', '/api/admin/users/999', { status: 'disabled' })).statusCode).toBe(404);
    const events = all<{ event: string; details: string }>(ctx.db, "SELECT event, details FROM audit_log WHERE event IN ('user_disabled','user_enabled','user_role_changed','ai_limit_changed') ORDER BY id");
    expect(events.map((e) => e.event)).toEqual(['user_disabled', 'user_enabled', 'user_role_changed', 'ai_limit_changed']);
    // Réactiver un admin sans 2FA le remet « en attente » ; un user avec mot de passe est actif (2FA facultative).
    const nina = await createAccount(ctx, { username: 'nina', totp: false, role: 'admin' });
    await call('PATCH', `/api/admin/users/${nina.id}`, { status: 'disabled' });
    expect((await call('PATCH', `/api/admin/users/${nina.id}`, { status: 'active' })).json<AdminUser>().status).toBe('pending');
    const leo = await createAccount(ctx, { username: 'leo', totp: false });
    await call('PATCH', `/api/admin/users/${leo.id}`, { status: 'disabled' });
    expect((await call('PATCH', `/api/admin/users/${leo.id}`, { status: 'active' })).json<AdminUser>().status).toBe('active');
  });

  it('dernier admin actif : ni désactivation, ni rétrogradation, ni suppression', async () => {
    ctx = await makeApp();
    const { account, call } = await admin();
    for (const patch of [{ status: 'disabled' }, { role: 'user' }]) {
      const r = await call('PATCH', `/api/admin/users/${account.id}`, patch);
      expect(r.statusCode, JSON.stringify(patch)).toBe(409);
      expect(errorOf(r).message).toMatch(/au moins un administrateur actif/);
    }
    expect((await call('DELETE', `/api/admin/users/${account.id}`)).statusCode).toBe(409);
    // Avec un second admin actif : rétrogradation possible.
    await createAccount(ctx, { username: 'adjoint', role: 'admin' });
    expect((await call('PATCH', `/api/admin/users/${account.id}`, { role: 'user' })).statusCode).toBe(200);
    expect((await call('GET', '/api/admin/users')).statusCode).toBe(404);
  });

  it('réinitialisation : lien à usage unique (24 h), sessions révoquées, retrait de la 2FA à l’acceptation', async () => {
    ctx = await makeApp({ publicUrl: 'https://fit.example.ch', allowedOrigins: ['https://fit.example.ch'] });
    const chef = await createAccount(ctx, { username: 'chef', role: 'admin' });
    const cookie = createSession(ctx.db, ctx.clock.now, { userId: chef.id, authMethod: 'passkey', reauth: true });
    const call = (method: 'GET' | 'POST', url: string, payload?: object) =>
      ctx.app.inject({ method, url, cookies: { '__Host-fw_session': cookie }, ...(payload ? { payload } : {}) });
    const bob = await createAccount(ctx, { username: 'bob' });
    const bobSession = createSession(ctx.db, ctx.clock.now, { userId: bob.id, authMethod: 'passkey' });
    const res = await call('POST', `/api/admin/users/${bob.id}/reset`, { remove_2fa: true });
    expect(res.statusCode, res.body).toBe(200);
    const link = res.json<ResetLinkResponse>();
    expect(link.url).toMatch(/^https:\/\/fit\.example\.ch\/reinitialisation#[\w-]{43}$/);
    expect(link.expires_at).toBe(new Date(ctx.clock.now.getTime() + 24 * 3600_000).toISOString());
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { '__Host-fw_session': bobSession } })).statusCode).toBe(401);
    expect((await call('POST', `/api/admin/users/${bob.id}/reset`, { remove_2fa: true, role: 'admin' })).statusCode).toBe(400);
    expect(get(ctx.db, "SELECT details FROM audit_log WHERE event = 'user_reset'")).toEqual({ details: '{"step":"created","remove_2fa":true}' });
    expect(JSON.stringify(all(ctx.db, 'SELECT * FROM audit_log'))).not.toContain(link.url.split('#')[1]);
  });

  it('suppression d’un compte par l’admin : cascade ; pas soi-même', async () => {
    ctx = await makeApp();
    const { account, call } = await admin();
    const bob = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    await bob('POST', '/api/weights', { date: '2026-11-30', weight_kg: 80 });
    const bobId = get<{ id: number }>(ctx.db, "SELECT id FROM users WHERE username = 'bob'")!.id;
    expect((await call('DELETE', `/api/admin/users/${bobId}`)).statusCode).toBe(204);
    expect(get(ctx.db, 'SELECT 1 FROM weights WHERE user_id = ?', bobId)).toBeUndefined();
    expect((await bob('GET', '/api/auth/me')).statusCode).toBe(401);
    expect((await call('DELETE', `/api/admin/users/${account.id}`)).statusCode).toBe(409);
    expect(get(ctx.db, "SELECT username, actor_id FROM audit_log WHERE event = 'user_deleted'")).toEqual({ username: 'bob', actor_id: account.id });
  });
});

describe('invitations', () => {
  it('création (lien une seule fois, jeton non conservé), liste, révocation, validation', async () => {
    ctx = await makeApp();
    const { call } = await admin();
    const res = await call('POST', '/api/admin/invitations', { role: 'user', suggested_name: 'Léa', expires_in_hours: 48 });
    expect(res.statusCode).toBe(201);
    const inv = res.json<InvitationInfo>();
    expect(inv).toMatchObject({ role: 'user', suggested_name: 'Léa', used_at: null, revoked: false });
    expect(inv.expires_at).toBe(new Date(ctx.clock.now.getTime() + 48 * 3600_000).toISOString());
    const token = inv.url!.split('#')[1]!;
    expect(inv.url).toBe(`http://localhost:3000/invitation#${token}`);
    expect(JSON.stringify(all(ctx.db, 'SELECT * FROM invitations'))).not.toContain(token);
    const list = (await call('GET', '/api/admin/invitations')).json<InvitationInfo[]>();
    expect(list).toHaveLength(1);
    expect(list[0]!.url).toBeUndefined();
    expect((await ctx.app.inject({ url: `/api/invitations/${token}` })).json<InvitationPreview>().suggested_name).toBe('Léa');
    expect((await call('DELETE', `/api/admin/invitations/${inv.id}`)).statusCode).toBe(204);
    expect((await call('GET', '/api/admin/invitations')).json<InvitationInfo[]>()[0]!.revoked).toBe(true);
    expect((await ctx.app.inject({ url: `/api/invitations/${token}` })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/admin/invitations/999')).statusCode).toBe(404);
    for (const bad of [
      { role: 'superadmin' },
      { role: 'user', expires_in_hours: 0 },
      { role: 'user', expires_in_hours: 169 },
      { role: 'user', suggested_name: '<b>x</b>' },
      { role: 'user', user_id: 1 },
    ]) {
      expect((await call('POST', '/api/admin/invitations', bad)).statusCode, JSON.stringify(bad)).toBe(400);
    }
    expect(all<{ event: string }>(ctx.db, "SELECT event FROM audit_log WHERE event LIKE 'invitation_%'").map((e) => e.event)).toEqual([
      'invitation_created',
      'invitation_revoked',
    ]);
  });
});

describe('journal global', () => {
  it('tous les événements, filtres event / user_id, pagination', async () => {
    ctx = await makeApp();
    const { account, call } = await admin();
    const bob = await createAccount(ctx, { username: 'bob' });
    await post(ctx, '/api/auth/login', { username: 'bob', password: 'faux' });
    const all1 = (await call('GET', '/api/admin/audit')).json<AuditEntry[]>();
    expect(all1.map((e) => e.event)).toEqual(['login_failure', 'login_success']);
    const filtered = (await call('GET', `/api/admin/audit?event=login_failure&user_id=${bob.id}`)).json<AuditEntry[]>();
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.username).toBe('bob');
    expect((await call('GET', `/api/admin/audit?user_id=${account.id}&limit=1`)).json<AuditEntry[]>()).toHaveLength(1);
    expect((await call('GET', `/api/admin/audit?before=${all1[0]!.id}`)).json<AuditEntry[]>().map((e) => e.id)).toEqual([all1[1]!.id]);
    expect((await call('GET', '/api/admin/audit?event=inconnu')).statusCode).toBe(400);
    expect((await call('GET', '/api/admin/audit?limit=1000')).statusCode).toBe(400);
  });

  it('nom de l’auteur (actor_username) par jointure, null sans auteur ou après suppression de l’auteur', async () => {
    ctx = await makeApp();
    const { account, call } = await admin();
    const second = await createAccount(ctx, { username: 'adjoint', role: 'admin' });
    const bob = await createAccount(ctx, { username: 'bob' });
    expect((await call('PATCH', `/api/admin/users/${bob.id}`, { ai_daily_limit: 5 })).statusCode).toBe(200);
    const entries = (await call('GET', '/api/admin/audit')).json<AuditEntry[]>();
    const changed = entries.find((e) => e.event === 'ai_limit_changed')!;
    expect(changed).toMatchObject({ user_id: bob.id, actor_id: account.id, username: 'bob', actor_username: 'chef' });
    expect(entries.find((e) => e.event === 'login_success')!.actor_username).toBeNull();
    // L'auteur est supprimé (par le second admin) : l'entrée reste, sans nom d'auteur.
    const cookie2 = await loginFull(ctx, second);
    const call2 = request(ctx.app, cookie2);
    expect((await call2('DELETE', `/api/admin/users/${account.id}`)).statusCode).toBe(204);
    const after = (await call2('GET', '/api/admin/audit?event=ai_limit_changed')).json<AuditEntry[]>();
    expect(after[0]).toMatchObject({ username: 'bob', actor_id: null, actor_username: null });
  });
});
