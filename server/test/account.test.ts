/**
 * Mon compte (docs/SECURITE.md §2–3, §5) : profil (XSS, .strict()), mot de passe, TOTP, codes de secours, sessions,
 * journal, export, suppression en cascade ; réauthentification exigée sur les actions sensibles.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AuditEntry, AuthUser, RecoveryCodesResponse, SessionInfo } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { createSession } from '../src/plugins/auth';
import { EXPORTED_TABLES, EXPORT_EXCLUDED } from '../src/services/accountExport';
import { regenerateRecoveryCodes } from '../src/services/recoveryCodes';
import { STRONG_PASSWORD, advance, createAccount, errorOf, loginFull, passwordStep, post, totpCode } from './auth.helpers';
import { request } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

/** Compte complet (mot de passe + TOTP) connecté, en mode sensible. */
async function fullAccount(username = 'alice', role: 'user' | 'admin' = 'user') {
  const account = await createAccount(ctx, { username, role });
  const cookie = await loginFull(ctx, account);
  return { account, cookie, call: request(ctx.app, cookie) };
}

describe('profil du compte', () => {
  it('GET/PUT : nom affiché validé (XSS, caractères de contrôle), champs supplémentaires refusés', async () => {
    ctx = await makeApp();
    const { call } = await fullAccount();
    expect((await call('GET', '/api/account')).json<AuthUser>()).toMatchObject({ username: 'alice', role: 'user' });
    const ok = await call('PUT', '/api/account', { display_name: '  Alice-Émilie O’Brien ' });
    expect(ok.json<AuthUser>().display_name).toBe('Alice-Émilie O’Brien');
    for (const display_name of ['<script>alert(1)</script>', 'a<b', 'tab\tname', '', 'x'.repeat(41), 'emoji 🎉']) {
      const r = await call('PUT', '/api/account', { display_name });
      expect(r.statusCode, display_name).toBe(400);
    }
    for (const extra of [{ role: 'admin' }, { user_id: 2 }, { status: 'active' }, { username: 'root' }]) {
      const r = await call('PUT', '/api/account', { display_name: 'Alice', ...extra });
      expect(r.statusCode, JSON.stringify(extra)).toBe(400);
    }
    expect(get(ctx.db, "SELECT role, status, username FROM users WHERE username = 'alice'")).toEqual({
      role: 'user',
      status: 'active',
      username: 'alice',
    });
  });
});

describe('mot de passe', () => {
  it('réauth requise, mot de passe actuel vérifié, politique, autres sessions révoquées', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount();
    const thirdCookie = createSession(ctx.db, ctx.clock.now, { userId: account.id, authMethod: 'passkey' });
    expect((await call('POST', '/api/account/password', { new_password: 'nouvelle phrase longue' })).statusCode).toBe(400);
    const wrong = await call('POST', '/api/account/password', { current_password: 'faux', new_password: 'nouvelle phrase longue' });
    expect(errorOf(wrong).message).toBe('Mot de passe actuel incorrect.');
    const weak = await call('POST', '/api/account/password', { current_password: STRONG_PASSWORD, new_password: 'trop court' });
    expect(errorOf(weak).message).toMatch(/au moins 12/);
    const res = await call('POST', '/api/account/password', { current_password: STRONG_PASSWORD, new_password: 'nouvelle phrase longue' });
    expect(res.statusCode).toBe(204);
    expect((await call('GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: thirdCookie } })).statusCode).toBe(401);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM auth_sessions')!.n).toBe(1);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'password_changed'")).toHaveLength(1);
    advance(ctx, 10 * 60_000);
    expect(errorOf(await call('POST', '/api/account/password', { new_password: 'x' })).code).toBe('REAUTH_REQUIRED');
  });
});

describe('TOTP et codes de secours', () => {
  it('2FA facultative pour un user : le TOTP peut être retiré (le mot de passe reste)', async () => {
    ctx = await makeApp();
    const { call } = await fullAccount();
    expect((await call('DELETE', '/api/account/totp')).statusCode).toBe(204);
    const me = (await call('GET', '/api/auth/me')).json<{ user: AuthUser; needs_2fa_setup: boolean }>();
    expect(me.user.totp_enabled).toBe(false);
    expect(me.needs_2fa_setup).toBe(false);
  });

  it('admin : dernière méthode refusée ; autorisée s’il reste une passkey', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount('alice', 'admin');
    const last = await call('DELETE', '/api/account/totp');
    expect(last.statusCode).toBe(409);
    expect(errorOf(last).message).toMatch(/dernière méthode/);
    const setup = await call('POST', '/api/account/totp/setup', {});
    expect(setup.statusCode).toBe(409); // déjà configuré
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('k', ?, x'00', 'iPhone', 'x')", account.id);
    expect((await call('DELETE', '/api/account/totp')).statusCode).toBe(204);
    expect((await call('GET', '/api/auth/me')).json<{ user: AuthUser }>().user.totp_enabled).toBe(false);
    // TOTP réactivé ensuite : pas de nouveaux codes de secours (pas la 1re méthode).
    const s = await call('POST', '/api/account/totp/setup', {});
    const secret = s.json<{ secret: string }>().secret;
    const en = await call('POST', '/api/account/totp/enable', { code: totpCode(ctx, secret) });
    expect(en.statusCode).toBe(204);
    expect(all<{ event: string }>(ctx.db, 'SELECT event FROM audit_log').map((e) => e.event)).toEqual(
      expect.arrayContaining(['totp_disabled', 'totp_enabled']),
    );
  });

  it('configuration expirée après 15 min ; réauth exigée hors session restreinte', async () => {
    ctx = await makeApp();
    const cookie = await createUserWithSession(ctx.app, { username: 'bob', reauth: true });
    const call = request(ctx.app, cookie);
    const s = await call('POST', '/api/account/totp/setup', {});
    advance(ctx, 9 * 60_000);
    run(ctx.db, 'UPDATE auth_sessions SET reauth_at = ?', ctx.clock.now.toISOString());
    advance(ctx, 7 * 60_000);
    const en = await call('POST', '/api/account/totp/enable', { code: totpCode(ctx, s.json<{ secret: string }>().secret) });
    expect(en.statusCode).toBe(409);
    advance(ctx, 10 * 60_000);
    expect(errorOf(await call('POST', '/api/account/totp/setup', {})).code).toBe('REAUTH_REQUIRED');
  });

  it('régénération des codes de secours : réauth, anciens codes invalidés, 2FA requise', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount();
    const old = regenerateRecoveryCodes(ctx.db, ctx.config.encryptionKey, account.id, 'x');
    const res = await call('POST', '/api/account/recovery-codes', {});
    expect(res.statusCode).toBe(200);
    const codes = res.json<RecoveryCodesResponse>().recovery_codes;
    expect(codes).toHaveLength(10);
    expect(codes).not.toContain(old[0]);
    const ticket = await passwordStep(ctx, account);
    expect((await post(ctx, '/api/auth/login/totp', { ticket, recovery_code: old[0] })).statusCode).toBe(401);
    expect((await post(ctx, '/api/auth/login/totp', { ticket, recovery_code: codes[0] })).statusCode).toBe(200);
    const none = request(ctx.app, await createUserWithSession(ctx.app, { username: 'sans2fa', reauth: true }));
    expect((await none('POST', '/api/account/recovery-codes', {})).statusCode).toBe(409);
  });
});

describe('sessions', () => {
  it('liste (identifiants publics), révocation d’une session, des autres, de la courante', async () => {
    ctx = await makeApp();
    const { account, cookie, call } = await fullAccount();
    const s2 = createSession(ctx.db, ctx.clock.now, { userId: account.id, authMethod: 'passkey', ip: '203.0.113.4', userAgent: 'iPhone' });
    const s3 = createSession(ctx.db, ctx.clock.now, { userId: account.id, authMethod: 'passkey' });
    const list = (await call('GET', '/api/account/sessions')).json<SessionInfo[]>();
    expect(list).toHaveLength(3);
    expect(list.filter((s) => s.current)).toHaveLength(1);
    for (const s of list) expect(s.id).toMatch(/^[\w-]{22}$/);
    expect(JSON.stringify(list)).not.toContain(cookie);
    const target = list.find((s) => s.ip === '203.0.113.4')!;
    expect(target).toMatchObject({ user_agent: 'iPhone', auth_method: 'passkey', current: false });
    expect((await call('DELETE', `/api/account/sessions/${target.id}`)).statusCode).toBe(204);
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: s2 } })).statusCode).toBe(401);
    expect((await call('DELETE', '/api/account/sessions/inconnue')).statusCode).toBe(404);
    expect((await call('DELETE', '/api/account/sessions')).statusCode).toBe(204);
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: s3 } })).statusCode).toBe(401);
    const current = (await call('GET', '/api/account/sessions')).json<SessionInfo[]>();
    expect(current).toHaveLength(1);
    const self = await call('DELETE', `/api/account/sessions/${current[0]!.id}`);
    expect(self.statusCode).toBe(204);
    expect(self.cookies.find((c) => c.name === 'fw_session')?.value).toBe('');
    expect((await call('GET', '/api/auth/me')).statusCode).toBe(401);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'session_revoked'")).toHaveLength(3);
  });
});

describe('journal personnel', () => {
  it('ses événements uniquement, récents d’abord, pagination, aucun secret', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount();
    const bob = await createAccount(ctx, { username: 'bob' });
    await post(ctx, '/api/auth/login', { username: 'bob', password: 'faux' });
    for (let i = 0; i < 3; i++) await post(ctx, '/api/auth/login', { username: 'alice', password: `faux${i}` }, { ip: `10.3.0.${i}` });
    const entries = (await call('GET', '/api/account/audit')).json<AuditEntry[]>();
    expect(entries.every((e) => e.user_id === account.id)).toBe(true);
    expect(entries.map((e) => e.event)).toEqual(['login_failure', 'login_failure', 'login_failure', 'login_success']);
    expect(entries[0]).toMatchObject({ username: 'alice', ip: '10.3.0.2', details: { method: 'password' } });
    const page = (await call('GET', `/api/account/audit?limit=2&before=${entries[1]!.id}`)).json<AuditEntry[]>();
    expect(page.map((e) => e.id)).toEqual([entries[2]!.id, entries[3]!.id]);
    expect((await call('GET', '/api/account/audit?user_id=' + bob.id)).statusCode).toBe(400);
    const raw = JSON.stringify(all(ctx.db, 'SELECT * FROM audit_log'));
    expect(raw).not.toMatch(/faux|cheval|totp_secret/);
  });
});

describe('export et suppression', () => {
  it('export JSON complet (réauth), sans secret, journalisé ; toute table à user_id est couverte', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount();
    await call('PUT', '/api/profile', {
      sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 62, activity_level: 'light',
      goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto',
    });
    await call('POST', '/api/diary/water', { date: '2026-12-01', ml: 500 });
    regenerateRecoveryCodes(ctx.db, ctx.config.encryptionKey, account.id, 'x');
    const res = await call('GET', '/api/account/export');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="fitwebapp-alice-2026-12-01.json"');
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json<{ account: AuthUser; data: Record<string, unknown[]>; audit: AuditEntry[] }>();
    expect(data.account).toMatchObject({ username: 'alice', totp_enabled: true });
    expect(data.data.profile).toHaveLength(1);
    expect(data.data.water_entries).toHaveLength(1);
    expect(data.data.weights).toHaveLength(1);
    expect(data.data.auth_sessions).toHaveLength(1);
    expect(data.audit.map((e) => e.event)).toContain('account_exported');
    const user = get<{ password_hash: string; totp_secret_enc: string }>(ctx.db, 'SELECT * FROM users WHERE id = ?', account.id)!;
    for (const secret of [user.password_hash, user.totp_secret_enc, account.totpSecret!, 'code_hash', 'p256dh', 'public_key', 'password_hash']) {
      expect(res.body).not.toContain(secret);
    }
    // Garde-fou : chaque table portant user_id est exportée ou exclue explicitement.
    const tables = all<{ name: string }>(ctx.db, "SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((t) => t.name)
      .filter((t) => all<{ name: string }>(ctx.db, `PRAGMA table_info(${t})`).some((c) => c.name === 'user_id'));
    const uncovered = tables.filter((t) => !(t in EXPORTED_TABLES) && !(t in EXPORT_EXCLUDED));
    expect(uncovered).toEqual([]);
    advance(ctx, 10 * 60_000);
    expect(errorOf(await call('GET', '/api/account/export')).code).toBe('REAUTH_REQUIRED');
  });

  it('suppression : réauth, cascade de toutes les données, journal anonymisé, dernier admin protégé', async () => {
    ctx = await makeApp();
    const { account, call } = await fullAccount();
    const other = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    await call('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61 });
    await call('POST', '/api/foods', { name: 'Barre', kcal: 100, protein_g: 1, carbs_g: 1, fat_g: 1 });
    await call('POST', '/api/reminders', { kind: 'custom', label: 'x', time: '08:00', days: [1], enabled: true });
    await other('POST', '/api/weights', { date: '2026-11-30', weight_kg: 90 });
    regenerateRecoveryCodes(ctx.db, ctx.config.encryptionKey, account.id, 'x');
    const res = await call('DELETE', '/api/account');
    expect(res.statusCode, res.body).toBe(204);
    expect(res.cookies.find((c) => c.name === 'fw_session')?.value).toBe('');
    const tables = all<{ name: string }>(ctx.db, "SELECT name FROM sqlite_master WHERE type = 'table'")
      .map((t) => t.name)
      .filter((t) => t !== 'audit_log' && all<{ name: string }>(ctx.db, `PRAGMA table_info(${t})`).some((c) => c.name === 'user_id'));
    for (const t of tables) {
      expect(get<{ n: number }>(ctx.db, `SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, account.id)!.n, t).toBe(0);
    }
    expect(get(ctx.db, 'SELECT id FROM users WHERE id = ?', account.id)).toBeUndefined();
    expect(get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM weights")!.n).toBe(1); // données de Bob intactes
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM audit_log WHERE user_id = ? OR actor_id = ?', account.id, account.id)!.n).toBe(0);
    expect(get(ctx.db, "SELECT username, user_id FROM audit_log WHERE event = 'user_deleted'")).toEqual({ username: 'alice', user_id: null });

    const admin = await createAccount(ctx, { username: 'chef', role: 'admin' });
    const adminCall = request(ctx.app, await loginFull(ctx, admin));
    const refused = await adminCall('DELETE', '/api/account');
    expect(refused.statusCode).toBe(409);
    expect(errorOf(refused).message).toMatch(/dernier administrateur/);
  });

  it('actions sensibles sans réauthentification → 403 REAUTH_REQUIRED', async () => {
    ctx = await makeApp();
    const call = request(ctx.app, await createUserWithSession(ctx.app, { username: 'zoe' }));
    const sensitive: Array<[Parameters<typeof call>[0], string, object?]> = [
      ['POST', '/api/account/password', { new_password: 'nouvelle phrase longue' }],
      ['POST', '/api/account/totp/setup', {}],
      ['POST', '/api/account/totp/enable', { code: '123456' }],
      ['DELETE', '/api/account/totp'],
      ['POST', '/api/account/passkeys/options', {}],
      ['POST', '/api/account/recovery-codes', {}],
      ['GET', '/api/account/export'],
      ['DELETE', '/api/account'],
    ];
    for (const [method, url, body] of sensitive) {
      const r = await call(method, url, body);
      expect(r.statusCode, `${method} ${url}`).toBe(403);
      expect(errorOf(r).code).toBe('REAUTH_REQUIRED');
    }
    expect(get(ctx.db, "SELECT id FROM users WHERE username = 'zoe'")).toBeDefined();
  });
});
