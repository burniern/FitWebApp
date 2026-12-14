/**
 * Invitations et réinitialisations (docs/SECURITE.md §2 et §5.5) : aperçu public, acceptation (session restreinte),
 * usage unique, expiration, révocation, amorçage (réclamation du compte n° 1), activation du TOTP, réinitialisation
 * avec ou sans retrait de la 2FA.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { InvitationPreview, MeResponse, RecoveryCodesResponse, ResetPreview, TotpSetupResponse } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { createSession } from '../src/plugins/auth';
import { base32Decode } from '../src/services/crypto';
import { bootstrapBanner, createInvitation, createReset, ensureBootstrapInvitation } from '../src/services/invitations';
import { createShortcutToken } from '../src/services/shortcutTokens';
import { totpAt } from '../src/services/totp';
import { STRONG_PASSWORD, advance, createAccount, errorOf, passwordStep, post, totpCode } from './auth.helpers';
import { makeApp, sessionCookie, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

const preview = (token: string) => ctx.app.inject({ url: `/api/invitations/${token}` });
const accept = (body: object) => post(ctx, '/api/invitations/accept', body);
const tokenOf = (url: string) => url.slice(url.indexOf('#') + 1);

describe('invitations', () => {
  it('user invité avec mot de passe : 2FA facultative → compte actif, session pleine, consentement à donner', async () => {
    ctx = await makeApp();
    const { token } = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const res = await accept({ token, username: 'ugo', display_name: 'Ugo', password: STRONG_PASSWORD });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>()).toMatchObject({ needs_2fa_setup: false, needs_consent: true, needs_email_verification: false });
    expect(get(ctx.db, "SELECT status FROM users WHERE username = 'ugo'")).toEqual({ status: 'active' });
    const cookie = sessionCookie(res);
    const blocked = await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json<{ error: { code: string } }>().error.code).toBe('CONSENT_REQUIRED');
    const ok = await post(ctx, '/api/account/consent', { legal_version: ctx.config.legalVersion, consent_health_data: true }, { cookie });
    expect(ok.json<MeResponse>().needs_consent).toBe(false);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } })).statusCode).toBe(200);
  });

  it('aperçu public puis acceptation (admin) : compte en attente, session restreinte, invitation consommée', async () => {
    ctx = await makeApp();
    const { token } = createInvitation(ctx.db, ctx.clock.now, { role: 'admin', suggestedName: 'Zoé' });
    const p = await preview(token);
    expect(p.statusCode).toBe(200);
    expect(p.json<InvitationPreview>()).toEqual({
      valid: true,
      role: 'admin',
      suggested_name: 'Zoé',
      claims_existing_data: false,
      expires_at: new Date(ctx.clock.now.getTime() + 24 * 3600_000).toISOString(),
    });
    const res = await accept({ token, username: 'Zoe.M', display_name: 'Zoé M.', password: STRONG_PASSWORD });
    expect(res.statusCode, res.body).toBe(200);
    const me = res.json<MeResponse>();
    expect(me).toMatchObject({ needs_2fa_setup: true, user: { username: 'zoe.m', display_name: 'Zoé M.', role: 'admin', has_password: true } });
    expect(get(ctx.db, "SELECT status FROM users WHERE username = 'zoe.m'")).toEqual({ status: 'pending' });
    expect(get(ctx.db, "SELECT auth_method, restricted FROM auth_sessions")).toEqual({ auth_method: 'invitation', restricted: 1 });
    // Usage unique.
    expect((await preview(token)).statusCode).toBe(404);
    const again = await accept({ token, username: 'autre', display_name: 'Autre', password: STRONG_PASSWORD });
    expect(again.statusCode).toBe(404);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'invitation_accepted'")).toHaveLength(1);
    // Rappels par défaut créés pour le nouveau compte.
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM reminders WHERE user_id = ?', me.user.id)!.n).toBeGreaterThan(0);
  });

  it('parcours : invitation → TOTP (setup/enable) → codes de secours, session pleine → reconnexion mot de passe + TOTP', async () => {
    ctx = await makeApp();
    const { token } = createInvitation(ctx.db, ctx.clock.now, { role: 'admin' });
    const res = await accept({ token, username: 'marc', display_name: 'Marc', password: STRONG_PASSWORD });
    const restricted = sessionCookie(res);
    run(ctx.db, "UPDATE users SET consent_version = ? WHERE username = 'marc'", ctx.config.legalVersion);
    const setup = await post(ctx, '/api/account/totp/setup', {}, { cookie: restricted });
    expect(setup.statusCode, setup.body).toBe(200);
    const { secret, otpauth_uri } = setup.json<TotpSetupResponse>();
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(otpauth_uri).toBe(`otpauth://totp/FitWebApp:marc?secret=${secret}&issuer=FitWebApp&algorithm=SHA1&digits=6&period=30`);
    expect(get<{ totp_pending_enc: string }>(ctx.db, "SELECT totp_pending_enc FROM users WHERE username = 'marc'")!.totp_pending_enc).not.toContain(secret);
    const wrong = await post(ctx, '/api/account/totp/enable', { code: '000000' }, { cookie: restricted });
    expect(wrong.statusCode).toBe(400);
    const code = totpAt(base32Decode(secret), ctx.clock.now.getTime());
    const enable = await post(ctx, '/api/account/totp/enable', { code }, { cookie: restricted });
    expect(enable.statusCode, enable.body).toBe(200);
    expect(enable.json<RecoveryCodesResponse>().recovery_codes).toHaveLength(10);
    const full = sessionCookie(enable);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: full } })).statusCode).toBe(200);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: restricted } })).statusCode).toBe(401);
    expect(get(ctx.db, "SELECT status FROM users WHERE username = 'marc'")).toEqual({ status: 'active' });
    // Le code utilisé pour l'activation ne peut pas resservir à la connexion (anti-rejeu).
    const acc = { id: 0, username: 'marc', password: STRONG_PASSWORD, totpSecret: secret };
    const ticket = await passwordStep(ctx, acc);
    expect((await post(ctx, '/api/auth/login/totp', { ticket, code })).statusCode).toBe(401);
    advance(ctx, 30_000);
    const login = await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, secret) });
    expect(login.statusCode).toBe(200);
    expect(login.json<MeResponse>().user).toMatchObject({ totp_enabled: true, recovery_codes_left: 10 });
  });

  it('invitation sans mot de passe (passkey seule), expirée, révoquée, jeton inconnu → 404 identiques', async () => {
    ctx = await makeApp();
    const ok = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const res = await accept({ token: ok.token, username: 'nina', display_name: 'Nina' });
    expect(res.statusCode).toBe(200);
    expect(res.json<MeResponse>().user.has_password).toBe(false);

    const expired = createInvitation(ctx.db, ctx.clock.now, { role: 'user', hours: 1 });
    const revoked = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    run(ctx.db, 'UPDATE invitations SET revoked_at = ? WHERE id = ?', ctx.clock.now.toISOString(), revoked.row.id);
    advance(ctx, 3600_000 + 1);
    const bodies = new Set<string>();
    for (const [i, t] of [expired.token, revoked.token, 'A'.repeat(43), 'court'].entries()) {
      const r = await ctx.app.inject({ url: `/api/invitations/${t}`, headers: { 'cf-connecting-ip': `10.1.0.${i}` } });
      expect(r.statusCode).toBe(404);
      bodies.add(r.body);
    }
    expect(bodies.size).toBe(1);
    const acc = await post(ctx, '/api/invitations/accept', { token: expired.token, username: 'olga', display_name: 'Olga' }, { ip: '10.1.1.1' });
    expect(acc.statusCode).toBe(404);
  });

  it('validation : nom pris (409), nom invalide, XSS dans le nom affiché, mot de passe faible, champs interdits', async () => {
    ctx = await makeApp();
    await createAccount(ctx, { username: 'pris' });
    const { token } = createInvitation(ctx.db, ctx.clock.now, { role: 'user' });
    const taken = await accept({ token, username: 'PRIS', display_name: 'X', password: STRONG_PASSWORD });
    expect(taken.statusCode).toBe(409);
    expect(errorOf(taken)).toEqual({ code: 'CONFLICT', message: 'Ce nom d’utilisateur est déjà pris.', key: 'username_taken' });
    for (const [body, pattern] of [
      [{ token, username: 'a', display_name: 'X' }, /Nom d’utilisateur invalide/],
      [{ token, username: 'élodie', display_name: 'X' }, /Nom d’utilisateur invalide/],
      [{ token, username: 'xss', display_name: '<script>alert(1)</script>' }, /Nom affiché invalide/],
      [{ token, username: 'xss', display_name: 'Nom\u0007' }, /Nom affiché invalide/],
      [{ token, username: 'xss', display_name: 'x'.repeat(41) }, /Nom affiché invalide/],
      [{ token, username: 'court', display_name: 'X', password: 'court' }, /mot de passe/],
      [{ token, username: 'pierre', display_name: 'X', password: 'pierre-et-le-loup' }, /mot de passe/],
      [{ token, username: 'role', display_name: 'X', role: 'admin' }, /role/],
      [{ token, username: 'uid', display_name: 'X', user_id: 1 }, /user_id/],
      [{ token, username: 'st', display_name: 'X', status: 'active' }, /status/],
    ] as const) {
      const r = await accept(body);
      expect(r.statusCode, JSON.stringify(body)).toBe(400);
      expect(errorOf(r).code).toBe('VALIDATION');
      expect(JSON.stringify(r.json())).toMatch(pattern);
    }
    // L'invitation n'a pas été consommée par les échecs.
    expect((await accept({ token, username: 'valide', display_name: 'Valide' })).statusCode).toBe(200);
  });

  it('le rôle vient de l’invitation, jamais de la requête', async () => {
    ctx = await makeApp();
    const { token } = createInvitation(ctx.db, ctx.clock.now, { role: 'admin' });
    const res = await accept({ token, username: 'chef', display_name: 'Chef' });
    expect(res.json<MeResponse>().user.role).toBe('admin');
  });

  it('limitation : jetons invalides comptés par IP (5 / 15 min)', async () => {
    ctx = await makeApp();
    for (let i = 0; i < 5; i++) {
      expect((await ctx.app.inject({ url: `/api/invitations/${'B'.repeat(43)}`, headers: { 'cf-connecting-ip': '10.2.0.1' } })).statusCode).toBe(404);
    }
    const blocked = await ctx.app.inject({ url: '/api/reset/xyz', headers: { 'cf-connecting-ip': '10.2.0.1' } });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
  });
});

describe('amorçage', () => {
  it('sans admin actif : invitation admin 1 h qui réclame l’utilisateur n° 1 (données existantes), régénérée', async () => {
    ctx = await makeApp();
    run(ctx.db, "INSERT INTO weights (user_id, date, weight_kg) VALUES (1, '2026-11-30', 80)");
    const url1 = ensureBootstrapInvitation(ctx.db, 'https://fit.example.ch', ctx.clock.now)!;
    expect(url1).toMatch(/^https:\/\/fit\.example\.ch\/invitation#[\w-]{43}$/);
    const url2 = ensureBootstrapInvitation(ctx.db, 'https://fit.example.ch', ctx.clock.now)!;
    expect((await preview(tokenOf(url1))).statusCode).toBe(404); // ancienne invitation révoquée
    const p = (await preview(tokenOf(url2))).json<InvitationPreview>();
    expect(p).toMatchObject({ role: 'admin', claims_existing_data: true, expires_at: new Date(ctx.clock.now.getTime() + 3600_000).toISOString() });
    const res = await accept({ token: tokenOf(url2), username: 'nicolas', display_name: 'Nicolas', password: STRONG_PASSWORD });
    expect(res.statusCode, res.body).toBe(200);
    // Phase 10 : l'amorçage crée le super admin (aucun super admin actif).
    expect(res.json<MeResponse>().user).toMatchObject({ id: 1, username: 'nicolas', role: 'superadmin' });
    // Données existantes conservées par le compte réclamé.
    const cookie = sessionCookie(res);
    // Simule une 2FA et le consentement (le compte reste « pending » tant que la 2FA n'est pas configurée par l'API).
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('k1', 1, x'00', 'iPhone', 'x')");
    run(ctx.db, 'UPDATE users SET consent_version = ? WHERE id = 1', ctx.config.legalVersion);
    run(ctx.db, 'UPDATE auth_sessions SET restricted = 0');
    expect((await ctx.app.inject({ url: '/api/weights', cookies: { fw_session: cookie } })).json()).toHaveLength(1);
    // Tant que l'admin n'a pas configuré sa 2FA, il reste « pending » : nouvelle invitation au démarrage suivant.
    expect(ensureBootstrapInvitation(ctx.db, 'https://fit.example.ch', ctx.clock.now)).not.toBeNull();
    run(ctx.db, "UPDATE users SET status = 'active' WHERE id = 1");
    expect(ensureBootstrapInvitation(ctx.db, 'https://fit.example.ch', ctx.clock.now)).toBeNull();
    expect(bootstrapBanner('https://x/invitation#t')).toContain('https://x/invitation#t');
  });

  it('installation neuve : l’invitation réclame le compte n° 1 vide (claims_existing_data = false)', async () => {
    ctx = await makeApp();
    const url = ensureBootstrapInvitation(ctx.db, 'http://localhost:3000', ctx.clock.now)!;
    expect((await preview(tokenOf(url))).json<InvitationPreview>().claims_existing_data).toBe(false);
  });
});

describe('réinitialisation', () => {
  it('avec retrait de la 2FA : aperçu, nouveau mot de passe, sessions révoquées, session restreinte', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice', role: 'admin' });
    run(ctx.db, "INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('k', ?, x'00', 'iPhone', 'x')", alice.id);
    const old = createSession(ctx.db, ctx.clock.now, { userId: alice.id, authMethod: 'passkey' });
    createShortcutToken(ctx.db, alice.id, { name: 'iPhone', scopes: ['water:write'], expiresDays: 30 }, ctx.clock.now);
    const { token, row } = createReset(ctx.db, ctx.clock.now, { userId: alice.id, remove2fa: true, createdBy: null });
    const p = await ctx.app.inject({ url: `/api/reset/${token}` });
    expect(p.json<ResetPreview>()).toEqual({ valid: true, username: 'alice', display_name: 'alice', remove_2fa: true, expires_at: row.expires_at });
    const weak = await post(ctx, '/api/reset/accept', { token, password: 'alice-1234567' });
    expect(weak.statusCode).toBe(400);
    const res = await post(ctx, '/api/reset/accept', { token, password: 'nouvelle phrase secrète' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<MeResponse>()).toMatchObject({ needs_2fa_setup: true, user: { totp_enabled: false, passkey_count: 0 } });
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: old } })).statusCode).toBe(401);
    expect(get(ctx.db, 'SELECT status FROM users WHERE id = ?', alice.id)).toEqual({ status: 'pending' });
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM shortcut_tokens WHERE user_id = ? AND revoked_at IS NULL', alice.id)).toEqual({ n: 0 });
    expect((await post(ctx, '/api/reset/accept', { token, password: 'encore une autre phrase' })).statusCode).toBe(404);
    // Connexion avec le nouveau mot de passe : session restreinte (aucune 2FA).
    const login = await post(ctx, '/api/auth/login', { username: 'alice', password: 'nouvelle phrase secrète' });
    expect(login.json()).toMatchObject({ status: 'ok', me: { needs_2fa_setup: true } });
  });

  it('sans retrait de la 2FA : mot de passe exigé, sessions révoquées, aucune session ouverte, connexion normale avec la 2FA', async () => {
    ctx = await makeApp();
    const alice = await createAccount(ctx, { username: 'alice' });
    const old = createSession(ctx.db, ctx.clock.now, { userId: alice.id, authMethod: 'passkey' });
    const first = createReset(ctx.db, ctx.clock.now, { userId: alice.id, remove2fa: false, createdBy: null });
    const second = createReset(ctx.db, ctx.clock.now, { userId: alice.id, remove2fa: false, createdBy: null });
    expect((await ctx.app.inject({ url: `/api/reset/${first.token}` })).statusCode).toBe(404);
    // Sans mot de passe : refusé, le lien reste valable.
    const missing = await post(ctx, '/api/reset/accept', { token: second.token });
    expect(missing.statusCode).toBe(400);
    expect(errorOf(missing).message).toMatch(/mot de passe/i);
    expect((await ctx.app.inject({ url: `/api/reset/${second.token}` })).json<ResetPreview>().remove_2fa).toBe(false);
    const res = await post(ctx, '/api/reset/accept', { token: second.token, password: 'nouvelle phrase secrète' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'password_reset' });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: old } })).statusCode).toBe(401);
    expect(get(ctx.db, 'SELECT status, totp_secret_enc IS NOT NULL AS totp FROM users WHERE id = ?', alice.id)).toEqual({ status: 'active', totp: 1 });
    expect(get(ctx.db, "SELECT details FROM audit_log WHERE event = 'user_reset'")).toEqual({
      details: '{"step":"accepted","remove_2fa":false,"changed":"password"}',
    });
    expect((await post(ctx, '/api/reset/accept', { token: second.token, password: 'encore une autre phrase' })).statusCode).toBe(404);
    // Ancien mot de passe refusé ; nouveau mot de passe → étape TOTP (2FA existante) → session complète.
    expect((await post(ctx, '/api/auth/login', { username: 'alice', password: STRONG_PASSWORD })).statusCode).toBe(401);
    const login = await post(ctx, '/api/auth/login', { username: 'alice', password: 'nouvelle phrase secrète' });
    const step = login.json<{ status: string; ticket: string }>();
    expect(step.status).toBe('totp_required');
    const totp = await post(ctx, '/api/auth/login/totp', { ticket: step.ticket, code: totpCode(ctx, alice.totpSecret!) });
    expect(totp.statusCode, totp.body).toBe(200);
    expect(totp.json<MeResponse>()).toMatchObject({ needs_2fa_setup: false, user: { totp_enabled: true } });
    // Lien expiré après 24 h.
    const third = createReset(ctx.db, ctx.clock.now, { userId: alice.id, remove2fa: false, createdBy: null });
    advance(ctx, 24 * 3600_000 + 1);
    expect((await post(ctx, '/api/reset/accept', { token: third.token, password: 'troisième phrase secrète' })).statusCode).toBe(404);
  });
});
