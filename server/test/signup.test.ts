/**
 * Phase 10 (docs/LANCEMENT_PUBLIC.md) : inscription (modes, code d'invitation, âge, consentements, Turnstile, limites,
 * domaines jetables, anti-énumération), vérification d'e-mail, renvoi, mot de passe oublié, connexion par e-mail,
 * changement d'adresse, consentement, mode « e-mails désactivés », configuration publique, envoi Resend simulé.
 * Aucun service externe réel : Mailer simulé, `fetch` simulé (Turnstile, Resend).
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { EmailVerifyResponse, LoginResponse, MeResponse, PublicConfig } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { SIGNUP_REFUSED_MESSAGE } from '../src/routes/signup';
import { canonicalEmail, ipPrefix, isDisposableEmail, normalizeEmail } from '../src/services/emailAddress';
import { verifyEmailMail } from '../src/services/emailTemplates';
import { createInviteCode } from '../src/services/inviteCodes';
import { createShortcutToken } from '../src/services/shortcutTokens';
import { purgeUnverifiedAccounts } from '../src/services/maintenance';
import { DisabledMailer, LogMailer, MailerError, RESEND_ENDPOINT, ResendMailer, createMailer } from '../src/services/mailer';
import { saveSettings, getSettings } from '../src/services/platformSettings';
import { TURNSTILE_VERIFY_URL } from '../src/services/turnstile';
import type { ClaudeClient } from '../src/types';
import { STRONG_PASSWORD, advance, createAccount, errorOf, loginFull, post, totpCode } from './auth.helpers';
import { request } from './fixtures';
import { makeApp, makeConfig, sessionCookie, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

const CLAUDE = {} as ClaudeClient; // client présent (capacité IA), jamais appelé ici
const EMAILS = { resendApiKey: 're_test' };

let seq = 0;
const body = (over: Record<string, unknown> = {}) => {
  seq++;
  return {
    email: `personne${seq}@example.ch`,
    username: `personne${seq}`,
    display_name: 'Léa',
    password: STRONG_PASSWORD,
    birth_year: 1990,
    accept_terms: true,
    consent_health_data: true,
    ...over,
  };
};
const signup = (payload: object, ip = '203.0.113.10') => post(ctx, '/api/auth/signup', payload, { ip });

describe('inscription libre', () => {
  it('201 : compte actif, session ouverte, consentements horodatés, e-mail de vérification, IA en attente de vérification', async () => {
    ctx = await makeApp(EMAILS, { claude: CLAUDE });
    const res = await signup(body({ email: ' Lea.Martin@Example.ch ', username: 'Lea', locale: 'fr-CH' }));
    expect(res.statusCode, res.body).toBe(201);
    const me = res.json<MeResponse>();
    expect(me).toMatchObject({
      needs_2fa_setup: false,
      needs_consent: false,
      needs_email_verification: true,
      user: { username: 'lea', email: 'lea.martin@example.ch', email_verified: false, role: 'user', has_password: true, supporter_until: null },
    });
    expect(me.ai_features.photo).toMatchObject({ available: false, reason: 'email_unverified', tier: 'free' });
    const cookie = sessionCookie(res);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } })).statusCode).toBe(200);
    const row = get<Record<string, unknown>>(
      ctx.db,
      'SELECT status, birth_year, locale, consent_version, consent_at, health_consent_at, email_canonical FROM users WHERE username = ?',
      'lea',
    )!;
    expect(row).toMatchObject({ status: 'active', birth_year: 1990, locale: 'fr-CH', consent_version: ctx.config.legalVersion, email_canonical: 'lea.martin@example.ch' });
    expect(row.consent_at).toBe(ctx.clock.now.toISOString());
    expect(row.health_consent_at).toBe(ctx.clock.now.toISOString());
    expect(get(ctx.db, 'SELECT auth_method, restricted FROM auth_sessions')).toEqual({ auth_method: 'signup', restricted: 0 });
    // E-mail de vérification : lien en fragment vers /verifier-email, aucun contenu distant.
    expect(ctx.mailer.sent).toHaveLength(1);
    const mail = ctx.mailer.sent[0]!;
    expect(mail).toMatchObject({ to: 'lea.martin@example.ch', kind: 'verify', subject: 'Confirmez votre adresse e-mail' });
    expect(mail.text).toMatch(/http:\/\/localhost:3000\/verifier-email#[\w-]{43}/);
    expect(mail.html).not.toMatch(/<img|<link|<script|src=/i);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'signup'")).toHaveLength(1);
    // Rappels par défaut créés.
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM reminders')!.n).toBeGreaterThan(0);

    // Vérification avec la session : MeResponse ; lien à usage unique.
    const token = ctx.mailer.lastToken('verify');
    const v = await post(ctx, '/api/auth/email/verify', { token }, { cookie });
    expect(v.statusCode, v.body).toBe(200);
    const after = v.json<MeResponse>();
    expect(after).toMatchObject({ needs_email_verification: false, user: { email_verified: true } });
    expect(after.ai_features.photo).toMatchObject({ available: true, reason: null, limit: 3, period: 'week' });
    expect((await post(ctx, '/api/auth/email/verify', { token }, { cookie })).statusCode).toBe(404);
    expect(all(ctx.db, "SELECT event FROM audit_log WHERE event = 'email_verified'")).toHaveLength(1);
  });

  it('vérification sans session (autre appareil) : { status: "email_verified" } ; lien expiré ou faux → 404', async () => {
    ctx = await makeApp(EMAILS);
    expect((await signup(body({ email: 'zoe@example.ch' }))).statusCode).toBe(201);
    const token = ctx.mailer.lastToken('verify');
    const v = await post(ctx, '/api/auth/email/verify', { token });
    expect(v.json<EmailVerifyResponse>()).toEqual({ status: 'email_verified' });
    expect(get(ctx.db, "SELECT email_verified_at IS NOT NULL AS ok FROM users WHERE email = 'zoe@example.ch'")).toEqual({ ok: 1 });
    expect((await post(ctx, '/api/auth/email/verify', { token: 'x'.repeat(43) })).statusCode).toBe(404);
    expect((await post(ctx, '/api/auth/email/verify', { token: 'court' })).statusCode).toBe(400);
    // Expiration (48 h).
    expect((await signup(body({ email: 'max@example.ch' }))).statusCode).toBe(201);
    const t2 = ctx.mailer.lastToken('verify', 'max@example.ch');
    advance(ctx, 49 * 3600_000);
    expect((await post(ctx, '/api/auth/email/verify', { token: t2 })).statusCode).toBe(404);
  });

  it('validation : âge minimum 18 ans, CGU et consentement santé obligatoires, mot de passe, domaines jetables, champs inconnus', async () => {
    ctx = await makeApp();
    const bad = async (over: Record<string, unknown>, pattern: RegExp) => {
      const res = await signup(body(over));
      expect(res.statusCode, `${JSON.stringify(over)} ${res.body}`).toBe(400);
      expect(errorOf(res).message).toMatch(pattern);
    };
    await bad({ birth_year: 2009 }, /au moins 18 ans/); // 2026 − 2009 = 17
    await bad({ birth_year: 2030 }, /Année de naissance invalide|au moins 18 ans/);
    await bad({ accept_terms: false }, /conditions d’utilisation/);
    await bad({ consent_health_data: false }, /données de santé/);
    await bad({ password: 'motdepasse' }, /12 caractères|courant/);
    await bad({ email: 'x@yopmail.com' }, /jetables/);
    await bad({ email: 'x@mx.mailinator.com' }, /jetables/);
    await bad({ email: 'pas-un-email' }, /Adresse e-mail invalide/);
    await bad({ username: '<script>' }, /Nom d’utilisateur invalide/);
    for (const extra of [{ role: 'admin' }, { status: 'active' }, { user_id: 1 }, { email_verified: true }]) {
      expect((await signup(body(extra))).statusCode, JSON.stringify(extra)).toBe(400);
    }
    // 18 ans dans l'année : accepté.
    expect((await signup(body({ birth_year: 2008 }))).statusCode).toBe(201);
    expect(get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM users WHERE role <> 'user'")!.n).toBe(1); // compte n° 1 (migration)
  });

  it('anti-énumération : e-mail (forme canonique) ou nom déjà pris → même 409 ; le titulaire de l’adresse est prévenu', async () => {
    ctx = await makeApp(EMAILS);
    expect((await signup(body({ email: 'jean.dupont@gmail.com', username: 'jean' }))).statusCode).toBe(201);
    ctx.mailer.sent.length = 0;
    const sameMail = await signup(body({ email: 'JeanDupont+fit@googlemail.com', username: 'autre-jean' }), '203.0.113.11');
    expect(sameMail.statusCode).toBe(409);
    expect(errorOf(sameMail)).toEqual({ code: 'CONFLICT', message: SIGNUP_REFUSED_MESSAGE });
    expect(ctx.mailer.sent.map((m) => [m.to, m.kind])).toEqual([['jean.dupont@gmail.com', 'signup_existing']]);
    const sameName = await signup(body({ email: 'nouveau@example.ch', username: 'JEAN' }), '203.0.113.12');
    expect(sameName.statusCode).toBe(409);
    expect(errorOf(sameName)).toEqual(errorOf(sameMail));
    expect(ctx.mailer.sent).toHaveLength(1);
    expect(sameMail.cookies.find((c) => c.name === 'fw_session')).toBeUndefined();
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'signup_rejected' ORDER BY id")).toEqual([
      { details: '{"reason":"email_taken"}' },
      { details: '{"reason":"username_taken"}' },
    ]);
    expect(get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM users WHERE role = 'user'")!.n).toBe(1);
  });

  it('limites : 3 inscriptions par jour et par IP (préfixe /64 en IPv6), plafond global configurable', async () => {
    ctx = await makeApp({ signupDailyLimit: 5 });
    for (let i = 0; i < 3; i++) expect((await signup(body(), '2001:db8:1:2::1')).statusCode).toBe(201);
    const fourth = await signup(body(), '2001:db8:1:2:ffff::9'); // même /64
    expect(fourth.statusCode).toBe(429);
    expect(fourth.headers['retry-after']).toBeDefined();
    expect((await signup(body(), '2001:db8:1:3::1')).statusCode).toBe(201); // autre /64
    expect((await signup(body(), '198.51.100.1')).statusCode).toBe(201);
    // Plafond global : 5 comptes créés en 24 h.
    const capped = await signup(body(), '198.51.100.2');
    expect(capped.statusCode).toBe(429);
    expect(errorOf(capped).message).toMatch(/momentanément limitées/);
    advance(ctx, 25 * 3600_000);
    expect((await signup(body(), '2001:db8:1:2::1')).statusCode).toBe(201);
  });

  it('sans mot de passe (passkey) : session restreinte (needs_2fa_setup) jusqu’à l’ajout de la passkey', async () => {
    ctx = await makeApp();
    const { password: _p, ...noPassword } = body();
    const res = await signup(noPassword);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<MeResponse>()).toMatchObject({ needs_2fa_setup: true, user: { has_password: false } });
    const cookie = sessionCookie(res);
    expect((await ctx.app.inject({ url: '/api/profile', cookies: { fw_session: cookie } })).statusCode).toBe(403);
    expect((await post(ctx, '/api/account/passkeys/options', {}, { cookie })).statusCode).toBe(200);
    expect(get(ctx.db, 'SELECT status FROM users WHERE id = ?', res.json<MeResponse>().user.id)).toEqual({ status: 'pending' });
  });
});

describe('inscription sur invitation et anti-robots', () => {
  it('mode invite_only : code obligatoire, à usages comptés, expiré ou révoqué refusé', async () => {
    ctx = await makeApp({ signupModeDefault: 'invite_only' });
    const { code } = createInviteCode(ctx.db, ctx.config.encryptionKey, ctx.clock.now, { uses: 2, days: 7, createdBy: null });
    expect(code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    expect(errorOf(await signup(body())).message).toMatch(/sur invitation/);
    expect(errorOf(await signup(body({ invite_code: 'AAAA-BBBB-CCCC' }))).message).toMatch(/invalide, expiré ou épuisé/);
    expect((await signup(body({ invite_code: code.toLowerCase().replaceAll('-', ' ') }), '198.51.100.20')).statusCode).toBe(201);
    expect((await signup(body({ invite_code: code }), '198.51.100.21')).statusCode).toBe(201);
    expect((await signup(body({ invite_code: code }), '198.51.100.22')).statusCode).toBe(400); // épuisé
    expect(get(ctx.db, 'SELECT uses_left FROM invite_codes')).toEqual({ uses_left: 0 });
    const exp = createInviteCode(ctx.db, ctx.config.encryptionKey, ctx.clock.now, { uses: 5, days: 1, createdBy: null });
    advance(ctx, 2 * 86_400_000);
    expect((await signup(body({ invite_code: exp.code }), '198.51.100.23')).statusCode).toBe(400);
    // Réglage plateforme prioritaire sur la valeur initiale.
    saveSettings(ctx.db, { ...getSettings(ctx.db, ctx.config), signup_mode: 'open' }, ctx.clock.now.toISOString(), null);
    expect((await signup(body(), '198.51.100.24')).statusCode).toBe(201);
  });

  it('Turnstile : jeton vérifié côté serveur (siteverify, IP cliente), refus → 400, Cloudflare injoignable → 503', async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let down = false;
    const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const b = JSON.parse(String(init?.body)) as Record<string, unknown>;
      calls.push({ url, body: b });
      if (down) throw new Error('réseau');
      const valid = String(b.response).startsWith('jeton-valide');
      return new Response(JSON.stringify({ success: valid, 'error-codes': [], hostname: 'localhost' }), { headers: { 'content-type': 'application/json' } });
    }) as typeof globalThis.fetch;
    ctx = await makeApp({ turnstile: { siteKey: 'site', secretKey: 'secret-ts' } }, { fetch });
    expect(errorOf(await signup(body())).message).toMatch(/anti-robot/);
    expect(calls).toHaveLength(0); // jeton absent : refus sans appel
    expect((await signup(body({ turnstile_token: 'faux' }))).statusCode).toBe(400);
    const ok = await signup(body({ turnstile_token: 'jeton-valide-1' }), '198.51.100.30');
    expect(ok.statusCode, ok.body).toBe(201);
    expect(calls.at(-1)).toEqual({ url: TURNSTILE_VERIFY_URL, body: { secret: 'secret-ts', response: 'jeton-valide-1', remoteip: '198.51.100.30' } });
    // Rejeu du même jeton : refusé localement, sans nouvel appel à Cloudflare.
    const n = calls.length;
    expect((await signup(body({ turnstile_token: 'jeton-valide-1' }), '198.51.100.32')).statusCode).toBe(400);
    expect(calls).toHaveLength(n);
    down = true;
    const unavailable = await signup(body({ turnstile_token: 'jeton-valide-2' }), '198.51.100.31');
    expect(unavailable.statusCode).toBe(503);
    expect(errorOf(unavailable).code).toBe('UPSTREAM_UNAVAILABLE');
    // Mot de passe oublié : même vérification.
    down = false;
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'x@example.ch' })).statusCode).toBe(400);
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'x@example.ch', turnstile_token: 'jeton-valide-3' })).statusCode).toBe(204);
  });

  it('Turnstile : « success » strictement vrai, nom d’hôte de l’application, action du formulaire', async () => {
    let reply: Record<string, unknown> = {};
    const fetch = (async () =>
      new Response(JSON.stringify(reply), { headers: { 'content-type': 'application/json' } })) as unknown as typeof globalThis.fetch;
    ctx = await makeApp({ turnstile: { siteKey: 'site', secretKey: 'secret-ts' } }, { fetch });
    const attempt = async (r: Record<string, unknown>, ip: string) => {
      reply = r;
      return (await signup(body({ turnstile_token: `jeton-${ip}` }), ip)).statusCode;
    };
    // « success » doit être le booléen true (pas une chaîne, pas absent).
    expect(await attempt({ success: 'true', hostname: 'localhost' }, '192.0.2.1')).toBe(400);
    expect(await attempt({ hostname: 'localhost' }, '192.0.2.2')).toBe(400);
    // Jeton obtenu sur un autre site avec la même clé (ou clé de test « example.com ») : refusé.
    expect(await attempt({ success: true, hostname: 'evil.example' }, '192.0.2.3')).toBe(400);
    expect(await attempt({ success: true }, '192.0.2.4')).toBe(400);
    // Jeton du formulaire « mot de passe oublié » présenté à l'inscription : refusé.
    expect(await attempt({ success: true, hostname: 'localhost', action: 'forgot' }, '192.0.2.5')).toBe(400);
    expect(await attempt({ success: true, hostname: 'LOCALHOST', action: 'signup' }, '192.0.2.6')).toBe(201);
    expect(get<{ n: number }>(ctx.db, "SELECT COUNT(*) AS n FROM users WHERE email IS NOT NULL")!.n).toBe(1);
  });
});

describe('mode « e-mails désactivés » (sans RESEND_API_KEY)', () => {
  it('inscription sans aucun envoi, vérification non exigée (IA disponible), mot de passe oublié silencieux', async () => {
    ctx = await makeApp({}, { claude: CLAUDE });
    const res = await signup(body({ email: 'ami@example.ch' }));
    expect(res.statusCode).toBe(201);
    const me = res.json<MeResponse>();
    expect(me).toMatchObject({ needs_email_verification: false, user: { email: 'ami@example.ch', email_verified: false } });
    expect(me.ai_features.photo).toMatchObject({ available: true, reason: null });
    expect((await post(ctx, '/api/auth/email/resend', {}, { cookie: sessionCookie(res) })).statusCode).toBe(204);
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'ami@example.ch' })).statusCode).toBe(204);
    expect(ctx.mailer.sent).toEqual([]);
    const config = (await ctx.app.inject({ url: '/api/public/config' })).json<PublicConfig>();
    expect(config.emails_enabled).toBe(false);
  });
});

describe('mot de passe oublié par e-mail', () => {
  it('204 systématique ; lien /reinitialiser ; nouveau mot de passe, sessions révoquées, aucune session ouverte, 2FA conservée', async () => {
    ctx = await makeApp(EMAILS);
    const a = await createAccount(ctx, { username: 'alice', email: 'alice@example.ch' });
    const old = await loginFull(ctx, a);
    createShortcutToken(ctx.db, a.id, { name: 'iPhone', scopes: ['water:write'], expiresDays: 30 }, ctx.clock.now);
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'inconnu@example.ch' })).statusCode).toBe(204);
    expect(ctx.mailer.sent).toEqual([]);
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'ALICE@example.ch' })).statusCode).toBe(204);
    expect(ctx.mailer.sent.map((m) => [m.to, m.kind])).toEqual([['alice@example.ch', 'reset']]);
    expect(ctx.mailer.sent[0]!.text).toMatch(/\/reinitialiser#[\w-]{43}/);
    const token = ctx.mailer.lastToken('reset');
    expect((await post(ctx, '/api/auth/password/reset', { token, password: 'alice123456789' })).statusCode).toBe(400);
    const res = await post(ctx, '/api/auth/password/reset', { token, password: 'nouvelle phrase secrète' });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ status: 'password_reset' });
    expect(res.cookies.find((c) => c.name === 'fw_session')).toBeUndefined();
    // Jetons des Raccourcis révoqués comme les sessions (phase 21).
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM shortcut_tokens WHERE user_id = ? AND revoked_at IS NULL', a.id)).toEqual({ n: 0 });
    expect((await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: old } })).statusCode).toBe(401);
    expect((await post(ctx, '/api/auth/password/reset', { token, password: 'encore une autre phrase' })).statusCode).toBe(404);
    // Connexion par e-mail avec le nouveau mot de passe : la 2FA reste exigée.
    advance(ctx, 30_000); // code TOTP suivant (anti-rejeu)
    const login = await post(ctx, '/api/auth/login', { username: ' Alice@Example.ch ', password: 'nouvelle phrase secrète' });
    expect(login.json<LoginResponse>().status).toBe('totp_required');
    const ticket = (login.json<LoginResponse>() as { ticket: string }).ticket;
    expect((await post(ctx, '/api/auth/login/totp', { ticket, code: totpCode(ctx, a.totpSecret!) })).statusCode).toBe(200);
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'user_reset'")).toEqual([
      { details: '{"step":"accepted","via":"email","changed":"password"}' },
    ]);
  });

  it('limites : 5 demandes par heure et par IP (429), 3 liens par heure et par compte (silencieux) ; lien valable 1 h', async () => {
    ctx = await makeApp(EMAILS);
    await createAccount(ctx, { username: 'bob', email: 'bob@example.ch' });
    for (let i = 0; i < 5; i++) expect((await post(ctx, '/api/auth/password/forgot', { email: 'bob@example.ch' }, { ip: '198.51.100.40' })).statusCode).toBe(204);
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'bob@example.ch' }, { ip: '198.51.100.40' })).statusCode).toBe(429);
    expect(ctx.mailer.sent).toHaveLength(3);
    // Seul le dernier lien fonctionne, pendant 1 h.
    const token = ctx.mailer.lastToken('reset');
    advance(ctx, 61 * 60_000);
    expect((await post(ctx, '/api/auth/password/reset', { token, password: 'nouvelle phrase secrète' })).statusCode).toBe(404);
  });

  it('connexion par e-mail : même message qu’un identifiant inconnu en cas d’échec', async () => {
    ctx = await makeApp();
    await createAccount(ctx, { username: 'carl', email: 'carl@example.ch', totp: false });
    const ok = await post(ctx, '/api/auth/login', { username: 'carl@example.ch', password: STRONG_PASSWORD });
    expect(ok.json<LoginResponse>()).toMatchObject({ status: 'ok', me: { user: { username: 'carl' } } });
    const wrong = await post(ctx, '/api/auth/login', { username: 'carl@example.ch', password: 'mauvais mot de passe' });
    const unknown = await post(ctx, '/api/auth/login', { username: 'personne@example.ch', password: 'mauvais mot de passe' });
    expect(errorOf(wrong)).toEqual(errorOf(unknown));
  });
});

describe('alerte de nouvelle connexion', () => {
  it('e-mail vérifié + nouvelle IP : alerte ; même IP ou adresse non vérifiée : rien', async () => {
    ctx = await makeApp(EMAILS);
    const a = await createAccount(ctx, { username: 'vera', email: 'vera@example.ch', totp: false });
    const login = (ip: string) => post(ctx, '/api/auth/login', { username: 'vera', password: a.password }, { ip });
    await login('198.51.100.50'); // première connexion : pas d'alerte
    await login('198.51.100.50'); // IP connue
    expect(ctx.mailer.sent).toEqual([]);
    await login('198.51.100.51');
    expect(ctx.mailer.sent.map((m) => [m.to, m.kind])).toEqual([['vera@example.ch', 'login_alert']]);
    expect(ctx.mailer.sent[0]!.text).toContain('198.51.100.51');
    const b = await createAccount(ctx, { username: 'nils', email: 'nils@example.ch', totp: false, emailVerified: false });
    await post(ctx, '/api/auth/login', { username: 'nils', password: b.password }, { ip: '198.51.100.60' });
    await post(ctx, '/api/auth/login', { username: 'nils', password: b.password }, { ip: '198.51.100.61' });
    expect(ctx.mailer.sent).toHaveLength(1);
  });
});

describe('renvoi et changement d’adresse', () => {
  it('renvoi limité (60 s, 3 par heure) ; adresse déjà vérifiée : rien n’est envoyé', async () => {
    ctx = await makeApp(EMAILS);
    const res = await signup(body({ email: 'eve@example.ch' }));
    const cookie = sessionCookie(res);
    const resend = () => post(ctx, '/api/auth/email/resend', {}, { cookie });
    expect((await resend()).statusCode).toBe(429); // lien d'inscription envoyé il y a moins de 60 s
    advance(ctx, 61_000);
    expect((await resend()).statusCode).toBe(204);
    advance(ctx, 61_000);
    expect((await resend()).statusCode).toBe(204);
    advance(ctx, 61_000);
    expect((await resend()).statusCode).toBe(429); // 3 liens dans l'heure
    expect(ctx.mailer.sent.filter((m) => m.kind === 'verify')).toHaveLength(3);
    const token = ctx.mailer.lastToken('verify');
    expect((await post(ctx, '/api/auth/email/verify', { token })).statusCode).toBe(200);
    advance(ctx, 3600_000);
    expect((await resend()).statusCode).toBe(204);
    expect(ctx.mailer.sent.filter((m) => m.kind === 'verify')).toHaveLength(3);
  });

  it('changement : réauthentification, confirmation par la nouvelle adresse, l’ancienne est prévenue ; adresse prise → même 204', async () => {
    ctx = await makeApp(EMAILS);
    const a = await createAccount(ctx, { username: 'anna', email: 'anna@example.ch' });
    await createAccount(ctx, { username: 'paul', email: 'paul@example.ch' });
    const cookie = await loginFull(ctx, a);
    const call = request(ctx.app, cookie);
    expect((await call('PUT', '/api/account/email', { email: 'anna.new@example.ch' })).statusCode).toBe(204);
    expect(ctx.mailer.sent.map((m) => [m.to, m.kind])).toEqual([['anna.new@example.ch', 'email_change']]);
    expect(get(ctx.db, 'SELECT email FROM users WHERE id = ?', a.id)).toEqual({ email: 'anna@example.ch' }); // inchangée avant confirmation
    const token = ctx.mailer.lastToken('email_change');
    const v = await post(ctx, '/api/auth/email/verify', { token }, { cookie });
    expect(v.json<MeResponse>().user).toMatchObject({ email: 'anna.new@example.ch', email_verified: true });
    expect(ctx.mailer.sent.at(-1)).toMatchObject({ to: 'anna@example.ch', kind: 'email_changed' });
    // Adresse d'un autre compte : 204, le titulaire est prévenu, rien ne change.
    expect((await call('PUT', '/api/account/email', { email: 'Paul@example.ch' })).statusCode).toBe(204);
    expect(ctx.mailer.sent.at(-1)).toMatchObject({ to: 'paul@example.ch', kind: 'signup_existing' });
    expect((await call('PUT', '/api/account/email', { email: 'x@yopmail.com' })).statusCode).toBe(400);
    advance(ctx, 11 * 60_000);
    expect(errorOf(await call('PUT', '/api/account/email', { email: 'z@example.ch' })).code).toBe('REAUTH_REQUIRED');
  });
});

describe('consentement', () => {
  it('nouvelle version des CGU : 403 CONSENT_REQUIRED hors compte/consentement/déconnexion, puis acceptation', async () => {
    ctx = await makeApp();
    const a = await createAccount(ctx, { username: 'old', totp: false, consent: false });
    const login = await post(ctx, '/api/auth/login', { username: 'old', password: a.password });
    const me = login.json<{ me: MeResponse }>().me;
    expect(me.needs_consent).toBe(true);
    const cookie = sessionCookie(login);
    const call = request(ctx.app, cookie);
    const blocked = await call('GET', '/api/profile');
    expect(blocked.statusCode).toBe(403);
    expect(errorOf(blocked).code).toBe('CONSENT_REQUIRED');
    expect((await call('GET', '/api/diary/2026-12-01')).statusCode).toBe(403);
    expect((await call('GET', '/api/auth/me')).statusCode).toBe(200);
    expect((await call('GET', '/api/account')).statusCode).toBe(200);
    expect((await call('GET', '/api/account/export')).statusCode).toBe(200); // export de ses données toujours possible
    expect((await call('POST', '/api/account/consent', { legal_version: 'ancienne', consent_health_data: true })).statusCode).toBe(409);
    expect((await call('POST', '/api/account/consent', { legal_version: ctx.config.legalVersion, consent_health_data: false })).statusCode).toBe(400);
    const ok = await call('POST', '/api/account/consent', { legal_version: ctx.config.legalVersion, consent_health_data: true });
    expect(ok.json<MeResponse>().needs_consent).toBe(false);
    expect((await call('GET', '/api/profile')).statusCode).toBe(200);
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'consent_accepted'")).toEqual([{ details: `{"version":"${ctx.config.legalVersion}"}` }]);
  });
});

describe('configuration publique', () => {
  it('GET /api/public/config sans session : mode, Turnstile, âge, CGU, dons, IA, e-mails, hôtes d’images', async () => {
    ctx = await makeApp({ turnstile: { siteKey: 'cle-site', secretKey: 'secret' }, recipeSites: ['marmiton.org'] });
    const res = await ctx.app.inject({ url: '/api/public/config' });
    expect(res.statusCode).toBe(200);
    expect(res.json<PublicConfig>()).toEqual({
      signup_mode: 'open',
      turnstile_site_key: 'cle-site',
      donations_auto: false,
      min_age: 18,
      legal_version: ctx.config.legalVersion,
      donation_links: [],
      ai_enabled: false,
      emails_enabled: false,
      recipe_image_hosts: ['*.marmiton.org', 'assets.afcdn.com', 'marmiton.org'],
    });
    expect(res.body).not.toContain('secret');
  });
});

describe('maintenance', () => {
  it('comptes jamais vérifiés supprimés après 7 jours (comptes sans adresse et vérifiés conservés)', async () => {
    ctx = await makeApp(EMAILS);
    expect((await signup(body({ email: 'jamais@example.ch', username: 'jamais' }))).statusCode).toBe(201);
    expect((await signup(body({ email: 'ok@example.ch', username: 'verifie' }))).statusCode).toBe(201);
    await post(ctx, '/api/auth/email/verify', { token: ctx.mailer.lastToken('verify', 'ok@example.ch') });
    await createAccount(ctx, { username: 'historique' });
    expect(purgeUnverifiedAccounts(ctx.db, new Date(ctx.clock.now.getTime() + 6 * 86_400_000))).toBe(0);
    expect(purgeUnverifiedAccounts(ctx.db, new Date(ctx.clock.now.getTime() + 8 * 86_400_000))).toBe(1);
    expect(all<{ username: string }>(ctx.db, "SELECT username FROM users WHERE role = 'user' ORDER BY username").map((u) => u.username)).toEqual(['historique', 'verifie']);
    expect(all(ctx.db, "SELECT username FROM audit_log WHERE event = 'account_purged'")).toEqual([{ username: 'jamais' }]);
  });
});

describe('adresses, modèles et envoi (unitaires)', () => {
  it('normalisation, forme canonique (Gmail, +étiquette), domaines jetables, préfixe IPv6 /64', () => {
    expect(normalizeEmail(' Jean.Dupont+Fit@GMail.com ')).toBe('jean.dupont+fit@gmail.com');
    expect(canonicalEmail('Jean.Dupont+Fit@googlemail.com')).toBe('jeandupont@gmail.com');
    expect(canonicalEmail('jean.dupont+x@example.ch')).toBe('jean.dupont@example.ch');
    expect(isDisposableEmail('a@yopmail.fr')).toBe(true);
    expect(isDisposableEmail('a@example.ch')).toBe(false);
    expect(ipPrefix('203.0.113.5')).toBe('203.0.113.5');
    expect(ipPrefix('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(ipPrefix('2001:db8::1')).toBe('2001:db8:0:0::/64');
  });

  it('modèles : texte + HTML échappé, sans contenu distant', () => {
    const m = verifyEmailMail({ locale: 'de-CH', publicUrl: 'https://fit.example.ch', name: '<b>Eve</b>', username: 'eve' }, 'https://fit.example.ch/verifier-email#abc', 48);
    expect(m.subject).toBe('Bestätigen Sie Ihre E-Mail-Adresse'); // catalogue allemand (phase 14)
    expect(m.html).toContain('&lt;b&gt;Eve&lt;/b&gt;');
    expect(m.html).not.toMatch(/<img|<link|<script|https?:\/\/(?!fit\.example\.ch)/);
    expect(m.text).toContain('Guten Tag <b>Eve</b>');
    expect(m.text).toContain('https://fit.example.ch/verifier-email#abc');
  });

  it('Resend : POST api.resend.com/emails, Bearer, JSON { from, to[], subject, html, text } ; erreur HTTP → MailerError', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let status = 200;
    const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init! });
      return new Response(status === 200 ? '{"id":"abc"}' : '{"message":"domaine non vérifié"}', { status });
    }) as typeof globalThis.fetch;
    const mailer = new ResendMailer({ apiKey: 're_secret', from: 'FitWebApp <no-reply@fit.ch>', fetch });
    await mailer.send({ to: 'a@example.ch', subject: 'S', text: 'T', html: '<p>H</p>', kind: 'verify' });
    expect(calls[0]!.url).toBe(RESEND_ENDPOINT);
    expect(calls[0]!.init.method).toBe('POST');
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer re_secret');
    expect(headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ from: 'FitWebApp <no-reply@fit.ch>', to: ['a@example.ch'], subject: 'S', html: '<p>H</p>', text: 'T' });
    status = 422;
    await expect(mailer.send({ to: 'a@example.ch', subject: 'S', text: 'T', html: 'H', kind: 'verify' })).rejects.toBeInstanceOf(MailerError);
    // Sans clé : journal en développement, envoi refusé (erreur claire) en production.
    expect(createMailer(makeConfig(), fetch, () => undefined)).toBeInstanceOf(LogMailer);
    expect(createMailer(makeConfig({ production: true }), fetch, () => undefined)).toBeInstanceOf(DisabledMailer);
    await expect(new DisabledMailer().send()).rejects.toThrow(/RESEND_API_KEY/);
    expect(createMailer(makeConfig({ resendApiKey: 're_x' }), fetch, () => undefined)).toBeInstanceOf(ResendMailer);
  });

  it('échec d’envoi : inscription réussie quand même, échec journalisé (email_log)', async () => {
    ctx = await makeApp(EMAILS);
    ctx.mailer.fail = true;
    expect((await signup(body())).statusCode).toBe(201);
    await new Promise((r) => setTimeout(r, 0));
    expect(all(ctx.db, 'SELECT kind, ok FROM email_log')).toEqual([{ kind: 'verify', ok: 0 }]);
    run(ctx.db, 'DELETE FROM email_log');
  });
});
