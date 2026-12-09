/**
 * Phase 10 — relecture de sécurité de la nouvelle surface publique (testeur-relecteur) :
 * abus d'inscription (normalisation, Unicode/homographes, domaines jetables), limites IPv6 /64 et IPv4 mappées,
 * énumération (messages ET travail effectué : un calcul scrypt dans tous les cas, envoi d'e-mail non attendu),
 * jetons e-mail (entropie, hachage seul, usage unique, expiration, séparation des usages), consentement sur TOUTES
 * les routes, 2FA obligatoire sur TOUTES les routes admin/superadmin, palier « Soutien » jamais lu de la requête,
 * mode « e-mails désactivés » sans fuite de lien, purge des comptes non vérifiés.
 * Aucun service externe : Mailer simulé, fetch interdit.
 */
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeResponse } from '../../shared/types';
import { all, get } from '../src/db/index';
import { SIGNUP_REFUSED_MESSAGE } from '../src/routes/signup';
import { consentAllows, createSession } from '../src/plugins/auth';
import { ipPrefix } from '../src/services/emailAddress';
import type { Mailer, MailMessage } from '../src/services/mailer';
import { purgeUnverifiedAccounts } from '../src/services/maintenance';
import { PasswordHasher } from '../src/services/passwords';
import { STRONG_PASSWORD, advance, createAccount, errorOf, post } from './auth.helpers';
import { TEST_SCRYPT_COST, createUserWithSession, makeApp, type TestContext } from './helpers';
import { registeredRoutes } from './routes.helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

const EMAILS = { resendApiKey: 're_test' };
let seq = 0;
const body = (over: Record<string, unknown> = {}) => {
  seq++;
  return {
    email: `pub${seq}@example.ch`,
    username: `pub${seq}`,
    display_name: 'Léa',
    password: STRONG_PASSWORD,
    birth_year: 1990,
    accept_terms: true,
    consent_health_data: true,
    ...over,
  };
};
let ipSeq = 0;
const freshIp = () => `198.51.100.${++ipSeq % 250}`;
const signup = (payload: object, ip = freshIp()) => post(ctx, '/api/auth/signup', payload, { ip });

/** Hacheur instrumenté : compte les calculs (même travail que l'adresse existe ou non). */
class CountingHasher extends PasswordHasher {
  hashes = 0;
  verifies = 0;
  constructor() {
    super(TEST_SCRYPT_COST);
  }
  override async hash(p: string): Promise<string> {
    this.hashes++;
    return super.hash(p);
  }
  override async verify(p: string, h: string | null): Promise<boolean> {
    this.verifies++;
    return super.verify(p, h);
  }
}

function concrete(path: string): string {
  return path.replace(':date', '2026-12-01').replace(':code', '7610000000000').replace(/:[a-zA-Z]+/g, '1');
}

describe('adresses : normalisation et contournements', () => {
  it('« + », points Gmail, majuscules, espaces : même compte (409 générique) ; Unicode et homographes refusés', async () => {
    ctx = await makeApp();
    expect((await signup(body({ email: 'jean.dupont@gmail.com', username: 'jean' }))).statusCode).toBe(201);
    for (const variant of ['Jean.Dupont+fit@GMAIL.com', 'jeandupont@googlemail.com', ' j.e.a.n.dupont@gmail.com ', 'JEAN.DUPONT@GMAIL.COM']) {
      const res = await signup(body({ email: variant }));
      expect(res.statusCode, variant).toBe(409);
      expect(errorOf(res).message).toBe(SIGNUP_REFUSED_MESSAGE);
    }
    // Hors Gmail, « + » est aussi retiré (les points, non : ce sont des boîtes distinctes chez la plupart des fournisseurs).
    expect((await signup(body({ email: 'marie@example.ch', username: 'marie' }))).statusCode).toBe(201);
    expect((await signup(body({ email: 'marie+2@example.ch' }))).statusCode).toBe(409);
    // Unicode : partie locale accentuée, domaine IDN non encodé, homographe cyrillique (« а » U+0430) → 400.
    for (const email of ['jéan@example.ch', 'x@exämple.ch', 'jeаn.dupont@gmail.com', 'jean@gmаil.com', 'a@b', 'a..b@example.ch']) {
      const res = await signup(body({ email }));
      expect(res.statusCode, email).toBe(400);
    }
    // Nom d'utilisateur homographe (cyrillique) ou en majuscules : refusé / normalisé (unicité insensible à la casse).
    expect((await signup(body({ username: 'jеan' }))).statusCode).toBe(400);
    expect((await signup(body({ username: 'JEAN' }))).statusCode).toBe(409);
    expect(get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM users WHERE email IS NOT NULL')!.n).toBe(2);
  });

  it('domaines jetables : sous-domaines et majuscules compris (inscription et changement d’adresse)', async () => {
    ctx = await makeApp();
    for (const email of ['x@yopmail.com', 'X@MAILINATOR.COM', 'x@mx.mailinator.com']) {
      const res = await signup(body({ email }));
      expect(res.statusCode, email).toBe(400);
      expect(errorOf(res).message).toMatch(/jetables/);
    }
    const cookie = await createUserWithSession(ctx.app, { reauth: true });
    const res = await ctx.app.inject({ method: 'PUT', url: '/api/account/email', payload: { email: 'moi@yopmail.fr' }, cookies: { fw_session: cookie } });
    expect(res.statusCode).toBe(400);
  });
});

describe('limites par réseau', () => {
  it('préfixe : IPv6 /64, IPv4 mappée ramenée à l’IPv4 (pas de seau commun), zone ignorée', () => {
    expect(ipPrefix('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(ipPrefix('::FFFF:c000:207')).toBe('192.0.2.7');
    expect(ipPrefix('0:0:0:0:0:ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(ipPrefix('::ffff:198.51.100.1')).not.toBe(ipPrefix('::ffff:198.51.100.2'));
    expect(ipPrefix('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
    expect(ipPrefix('2001:DB8:aa:bb::1')).toBe(ipPrefix('2001:db8:aa:bb:ffff:ffff:ffff:ffff'));
    expect(ipPrefix('2001:db8:aa:bb::1')).not.toBe(ipPrefix('2001:db8:aa:bc::1'));
  });

  it('inscription : 3 par jour pour tout un /64 IPv6 ; un autre /64 reste libre', async () => {
    ctx = await makeApp();
    for (let i = 1; i <= 3; i++) expect((await signup(body(), `2001:db8:5:6::${i}`)).statusCode).toBe(201);
    const blocked = await signup(body(), '2001:db8:5:6:ffff:1:2:3');
    expect(blocked.statusCode).toBe(429);
    expect(errorOf(blocked).code).toBe('RATE_LIMITED');
    expect((await signup(body(), '2001:db8:5:7::1')).statusCode).toBe(201);
  });

  it('connexion : 5 échecs par /64 IPv6 (rotation d’adresses inutile)', async () => {
    ctx = await makeApp();
    for (let i = 1; i <= 5; i++) {
      const res = await post(ctx, '/api/auth/login', { username: `inconnu${i}`, password: 'mauvais-mot-de-passe' }, { ip: `2001:db8:9:9::${i}` });
      expect(res.statusCode).toBe(401);
    }
    const res = await post(ctx, '/api/auth/login', { username: 'inconnu9', password: 'mauvais-mot-de-passe' }, { ip: '2001:db8:9:9:abcd::1' });
    expect(res.statusCode).toBe(429);
  });

  it('connexion par e-mail : les écritures d’une même adresse partagent le délai du compte', async () => {
    ctx = await makeApp();
    await createAccount(ctx, { username: 'victime', email: 'victime.nom@gmail.com', totp: false });
    const variants = ['victime.nom@gmail.com', 'Victime.Nom+a@gmail.com', 'victimenom+b@googlemail.com', 'VICTIMENOM@GMAIL.COM', 'v.i.c.t.i.m.e.nom@gmail.com'];
    for (const [i, v] of variants.entries()) {
      expect((await post(ctx, '/api/auth/login', { username: v, password: 'mauvais-mot-de-passe' }, { ip: `203.0.113.${i + 1}` })).statusCode).toBe(401);
    }
    // 6e essai, nouvelle IP, nouvelle écriture : délai progressif du compte.
    const res = await post(ctx, '/api/auth/login', { username: 'victime.nom+zz@gmail.com', password: STRONG_PASSWORD }, { ip: '203.0.113.99' });
    expect(res.statusCode).toBe(429);
    advance(ctx, 2000);
    const ok = await post(ctx, '/api/auth/login', { username: 'victime.nom+zz@gmail.com', password: STRONG_PASSWORD }, { ip: '203.0.113.99' });
    expect(ok.statusCode, ok.body).toBe(200);
  });
});

describe('énumération : messages et travail identiques', () => {
  it('connexion : adresse inconnue ou mot de passe faux → même 401, un calcul scrypt dans les deux cas', async () => {
    const hasher = new CountingHasher();
    ctx = await makeApp({}, { passwords: hasher });
    await createAccount(ctx, { username: 'connu', email: 'connu@example.ch', totp: false });
    const before = hasher.verifies;
    const a = await post(ctx, '/api/auth/login', { username: 'inconnu@example.ch', password: 'mauvais-mot-de-passe' }, { ip: '192.0.2.10' });
    expect(hasher.verifies - before).toBe(1);
    const b = await post(ctx, '/api/auth/login', { username: 'connu@example.ch', password: 'mauvais-mot-de-passe' }, { ip: '192.0.2.11' });
    expect(hasher.verifies - before).toBe(2);
    expect(a.statusCode).toBe(401);
    expect(a.body).toBe(b.body);
  });

  it('inscription : adresse prise → hachage du mot de passe effectué quand même, message unique', async () => {
    const hasher = new CountingHasher();
    ctx = await makeApp(EMAILS, { passwords: hasher });
    expect((await signup(body({ email: 'pris@example.ch', username: 'pris' }))).statusCode).toBe(201);
    const h = hasher.hashes;
    const taken = await signup(body({ email: 'pris@example.ch' }));
    expect(hasher.hashes - h).toBe(1);
    const user = await signup(body({ username: 'pris' }));
    expect(errorOf(taken)).toEqual(errorOf(user));
  });

  it('mot de passe oublié : 204 vide pour un compte connu, inconnu ou désactivé ; l’envoi n’est jamais attendu', async () => {
    let started = 0;
    const hanging: Mailer = {
      configured: true,
      send: () => {
        started++;
        return new Promise<void>(() => undefined); // Resend « bloqué » : la réponse ne doit pas l'attendre
      },
    };
    ctx = await makeApp(EMAILS, { mailer: hanging });
    await createAccount(ctx, { username: 'present', email: 'present@example.ch' });
    await createAccount(ctx, { username: 'eteint', email: 'eteint@example.ch', status: 'disabled' });
    const bodies = [];
    for (const [i, email] of ['present@example.ch', 'absent@example.ch', 'eteint@example.ch'].entries()) {
      const res = await post(ctx, '/api/auth/password/forgot', { email }, { ip: `192.0.2.${40 + i}` });
      expect(res.statusCode).toBe(204);
      bodies.push(res.body);
    }
    expect(new Set(bodies)).toEqual(new Set(['']));
    expect(started).toBe(1); // seul le compte actif reçoit un lien
  });
});

describe('jetons envoyés par e-mail', () => {
  it('256 bits, seul le SHA-256 est stocké, lien en fragment, usage unique, expiration, usages séparés', async () => {
    ctx = await makeApp(EMAILS);
    const res = await signup(body({ email: 'jeton@example.ch', username: 'jeton' }));
    expect(res.statusCode).toBe(201);
    const mail = ctx.mailer.sent.find((m) => m.kind === 'verify')!;
    expect(mail.text).toMatch(/\/verifier-email#[A-Za-z0-9_-]{43}\b/);
    expect(mail.text).not.toMatch(/\?token=|verifier-email\/[A-Za-z0-9_-]{20,}/);
    const token = ctx.mailer.lastToken('verify', 'jeton@example.ch');
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    // Le jeton en clair n'est nulle part en base.
    const rows = all<Record<string, unknown>>(ctx.db, 'SELECT * FROM email_tokens');
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(rows.map((r) => r.token_hash)).toContain(createHash('sha256').update(token).digest('hex'));
    // Un jeton de vérification ne sert pas à réinitialiser le mot de passe.
    expect((await post(ctx, '/api/auth/password/reset', { token, password: 'une-autre-phrase-solide' })).statusCode).toBe(404);
    expect((await post(ctx, '/api/auth/email/verify', { token })).statusCode).toBe(200);
    expect((await post(ctx, '/api/auth/email/verify', { token })).statusCode).toBe(404); // usage unique

    // Réinitialisation : 1 h.
    await createAccount(ctx, { username: 'oubli', email: 'oubli@example.ch' });
    expect((await post(ctx, '/api/auth/password/forgot', { email: 'oubli@example.ch' }, { ip: '192.0.2.60' })).statusCode).toBe(204);
    const reset = ctx.mailer.lastToken('reset', 'oubli@example.ch');
    advance(ctx, 61 * 60 * 1000);
    expect((await post(ctx, '/api/auth/password/reset', { token: reset, password: 'une-autre-phrase-solide' }, { ip: '192.0.2.61' })).statusCode).toBe(404);
  });
});

describe('consentement : aucune route oubliée', () => {
  it('session sans consentement → 403 CONSENT_REQUIRED sur toute route /api non publique hors compte', async () => {
    ctx = await makeApp();
    await ctx.app.ready();
    const cookie = await createUserWithSession(ctx.app, { consent: false, reauth: true });
    const routes = registeredRoutes(ctx.app).filter((r) => r.path.startsWith('/api') && r.method !== 'HEAD');
    const PUBLIC = /^(GET \/api\/health(\/ready)?|POST \/api\/auth\/(login|login\/totp|passkey\/login\/(options|verify)|signup|email\/verify|password\/(forgot|reset))|GET \/api\/invitations\/:token|POST \/api\/invitations\/accept|GET \/api\/reset\/:token|POST \/api\/reset\/accept|GET \/api\/public\/config|POST \/api\/webhooks\/stripe|POST \/api\/shortcuts\/(water|weight|steps|wellbeing))$/;
    // Raccourcis (phase 21) : jeton personnel sans session ; le consentement est vérifié sur le compte du jeton
    // (test « consentement retiré » de shortcuts.test.ts).
    const leaks: string[] = [];
    let checked = 0;
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC.test(key) || consentAllows(r.method, r.path)) continue;
      checked++;
      const res = await ctx.app.inject({
        method: r.method as 'GET',
        url: concrete(r.path),
        cookies: { fw_session: cookie },
        ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }),
      });
      if (res.statusCode !== 403 || errorOf(res).code !== 'CONSENT_REQUIRED') leaks.push(`${key} → ${res.statusCode}`);
    }
    expect(checked).toBeGreaterThan(60);
    expect(leaks).toEqual([]);
    // Médias aussi.
    expect((await ctx.app.inject({ url: '/media/exercises/Squat/0.jpg', cookies: { fw_session: cookie } })).statusCode).toBe(403);
    // Routes permises : compte (export, suppression…), réauthentification, déconnexion, /me.
    expect(consentAllows('GET', '/api/auth/me')).toBe(true);
    expect(consentAllows('GET', '/api/profile')).toBe(false);
    expect(consentAllows('POST', '/api/ai/analyze-photo')).toBe(false);
  });
});

describe('2FA obligatoire pour l’administration', () => {
  it.each(['admin', 'superadmin'] as const)('%s sans 2FA (même réauthentifié) : 403 FORBIDDEN sur toutes les routes /api/admin et /api/superadmin', async (role) => {
    ctx = await makeApp();
    await ctx.app.ready();
    const cookie = await createUserWithSession(ctx.app, { role, reauth: true });
    const routes = registeredRoutes(ctx.app).filter((r) => /^\/api\/(super)?admin\//.test(r.path) && r.method !== 'HEAD');
    expect(routes.length).toBeGreaterThan(12);
    const open: string[] = [];
    for (const r of routes) {
      const res = await ctx.app.inject({
        method: r.method as 'GET',
        url: concrete(r.path),
        cookies: { fw_session: cookie },
        ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }),
      });
      if (res.statusCode !== 403 || errorOf(res).code !== 'FORBIDDEN') open.push(`${r.method} ${r.path} → ${res.statusCode}`);
    }
    expect(open).toEqual([]);
    const me = (await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } })).json<MeResponse>();
    expect(me.needs_2fa_setup).toBe(true);
  });
});

describe('palier « Soutien » et rôle : jamais lus de la requête', () => {
  it('inscription, compte et consentement refusent supporter_until / role / user_id ; un admin ne peut pas l’attribuer', async () => {
    ctx = await makeApp();
    for (const extra of [{ supporter_until: '2030-01-01T00:00:00Z' }, { role: 'superadmin' }, { user_id: 1 }, { email_verified: true }]) {
      expect((await signup(body(extra))).statusCode, JSON.stringify(extra)).toBe(400);
    }
    const cookie = await createUserWithSession(ctx.app, { username: 'simple', reauth: true });
    const put = await ctx.app.inject({ method: 'PUT', url: '/api/account', payload: { display_name: 'Simple', supporter_until: '2030-01-01T00:00:00Z' }, cookies: { fw_session: cookie } });
    expect(put.statusCode).toBe(400);
    const consent = await ctx.app.inject({ method: 'POST', url: '/api/account/consent', payload: { legal_version: ctx.config.legalVersion, consent_health_data: true, role: 'admin' }, cookies: { fw_session: cookie } });
    expect(consent.statusCode).toBe(400);
    // Admin (non super admin) avec 2FA et réauthentifié : 404 sur la route du palier.
    const admin = await createAccount(ctx, { username: 'adjoint', role: 'admin' });
    const adminCookie = createSession(ctx.db, ctx.clock.now, { userId: admin.id, authMethod: 'password_totp', restricted: false, reauth: true });
    const simpleId = get<{ id: number }>(ctx.db, "SELECT id FROM users WHERE username = 'simple'")!.id;
    expect((await ctx.app.inject({ url: '/api/admin/users', cookies: { fw_session: adminCookie } })).statusCode).toBe(200);
    expect(
      (await ctx.app.inject({ method: 'POST', url: `/api/superadmin/users/${simpleId}/supporter`, payload: { months: 12 }, cookies: { fw_session: adminCookie } })).statusCode,
    ).toBe(404);
    // Ni par la modification admin d'un compte (schéma strict).
    expect(
      (await ctx.app.inject({ method: 'PATCH', url: `/api/admin/users/${simpleId}`, payload: { supporter_until: '2030-01-01T00:00:00Z' }, cookies: { fw_session: adminCookie } })).statusCode,
    ).toBe(400);
    expect(get<{ s: string | null }>(ctx.db, 'SELECT supporter_until AS s FROM users WHERE id = ?', simpleId)!.s).toBeNull();
  });
});

describe('mode « e-mails désactivés »', () => {
  it('aucun lien de réinitialisation dans une réponse accessible à l’utilisateur ; rien n’est envoyé', async () => {
    const sent: MailMessage[] = [];
    ctx = await makeApp({}, { mailer: { configured: true, send: async (m) => void sent.push(m) } });
    const res = await signup(body({ email: 'ami@example.ch', username: 'ami' }));
    expect(res.statusCode).toBe(201);
    const cookie = /fw_session=([^;]+)/.exec(String(res.headers['set-cookie']))![1]!;
    const forgot = await post(ctx, '/api/auth/password/forgot', { email: 'ami@example.ch' }, { ip: '192.0.2.70' });
    expect(forgot.statusCode).toBe(204);
    expect(forgot.body).toBe('');
    const me = await ctx.app.inject({ url: '/api/auth/me', cookies: { fw_session: cookie } });
    const exp = await ctx.app.inject({ url: '/api/account/audit', cookies: { fw_session: cookie } });
    for (const r of [res, forgot, me, exp]) expect(r.body).not.toMatch(/reinitialis|#[A-Za-z0-9_-]{43}/);
    expect(sent).toEqual([]);
    expect(all(ctx.db, 'SELECT * FROM email_tokens')).toEqual([]);
    expect(me.json<MeResponse>().needs_email_verification).toBe(false);
  });

  it('activer les e-mails plus tard ne purge pas les comptes créés sans e-mails', async () => {
    ctx = await makeApp();
    expect((await signup(body({ email: 'ancien@example.ch', username: 'ancien' }))).statusCode).toBe(201);
    // Plus tard, RESEND_API_KEY est configurée et la purge quotidienne tourne.
    expect(purgeUnverifiedAccounts(ctx.db, new Date(ctx.clock.now.getTime() + 30 * 86_400_000))).toBe(0);
    expect(get(ctx.db, "SELECT username FROM users WHERE username = 'ancien'")).toEqual({ username: 'ancien' });
  });
});
