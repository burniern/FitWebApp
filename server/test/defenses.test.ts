/**
 * Défenses transverses (docs/SECURITE.md §4, §5.3, §5.4) : CSRF, Cloudflare Access (JWKS simulé), en-têtes,
 * e-mail Access lié au compte, audit des refus, quota IA journalisé.
 */
import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { afterEach, describe, expect, it } from 'vitest';
import type { MeResponse } from '../../shared/types';
import { all, run } from '../src/db/index';
import { createSession } from '../src/plugins/auth';
import { withAiQuota } from '../src/services/aiQuota';
import type { ClaudeClient } from '../src/types';
import { createAccount, errorOf, totpCode } from './auth.helpers';
import { json, mockFetch } from './fixtures';
import { createUserWithSession, makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx?.app.close();
});

describe('CSRF', () => {
  it('méthode non sûre sans en-tête, avec Origin étrangère ou Sec-Fetch-Site cross-site → 403 CSRF', async () => {
    ctx = await makeApp({ allowedOrigins: ['http://localhost:3000', 'https://nas.tail.ts.net'] }, {}, { csrfHeader: false });
    const cookie = await createUserWithSession(ctx.app, { username: 'alice' });
    const send = (headers: Record<string, string>, url = '/api/weights') =>
      ctx.app.inject({ method: 'POST', url, cookies: { fw_session: cookie }, headers, payload: { date: '2026-12-01', weight_kg: 60 } });
    const cases: Array<Record<string, string>> = [
      {},
      { 'x-fw-requested-with': 'autre' },
      { 'x-fw-requested-with': 'fitwebapp', origin: 'https://evil.example' },
      { 'x-fw-requested-with': 'fitwebapp', origin: 'null' },
      { 'x-fw-requested-with': 'fitwebapp', 'sec-fetch-site': 'cross-site' },
    ];
    for (const headers of cases) {
      const r = await send(headers);
      expect(r.statusCode, JSON.stringify(headers)).toBe(403);
      expect(errorOf(r)).toEqual({ code: 'CSRF', message: 'Requête refusée par la protection anti-falsification (CSRF).', key: 'csrf' });
    }
    // Routes publiques aussi (connexion, invitation).
    expect((await send({}, '/api/auth/login')).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: 'DELETE', url: '/api/account/sessions', cookies: { fw_session: cookie } })).statusCode).toBe(403);
    expect(all(ctx.db, 'SELECT * FROM weights')).toEqual([]);
    // Acceptées : en-tête seul, origine autorisée (PUBLIC_URL ou EXTRA_ORIGINS), same-origin / none.
    for (const headers of [
      { 'x-fw-requested-with': 'fitwebapp' } as Record<string, string>,
      { 'x-fw-requested-with': 'fitwebapp', origin: 'http://localhost:3000', 'sec-fetch-site': 'same-origin' },
      { 'x-fw-requested-with': 'fitwebapp', origin: 'https://nas.tail.ts.net', 'sec-fetch-site': 'none' },
    ]) {
      expect((await send(headers)).statusCode, JSON.stringify(headers)).toBe(200);
    }
    // Méthodes sûres : pas d'en-tête requis.
    expect((await ctx.app.inject({ url: '/api/weights', cookies: { fw_session: cookie } })).statusCode).toBe(200);
  });
});

describe('Cloudflare Access', () => {
  const TEAM = 'equipe.cloudflareaccess.com';
  const AUD = 'aud-de-test-0123456789abcdef';

  async function setup(extra: { exempt?: string[] } = {}) {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
    const fetcher = mockFetch((url) => {
      if (url === `https://${TEAM}/cdn-cgi/access/certs`) return json({ keys: [jwk] });
      return new Response('introuvable', { status: 404 });
    });
    ctx = await makeApp({ cfAccess: { teamDomain: TEAM, aud: AUD }, cfAccessExemptCidrs: extra.exempt ?? [] }, { fetch: fetcher.fetch });
    const sign = (claims: Record<string, unknown> = {}, opts: { key?: typeof privateKey; aud?: string; iss?: string; exp?: number } = {}) => {
      const now = Math.floor(ctx.clock.now.getTime() / 1000);
      return new SignJWT({ email: 'alice@example.ch', ...claims })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(opts.iss ?? `https://${TEAM}`)
        .setAudience(opts.aud ?? AUD)
        .setIssuedAt(now - 10)
        .setExpirationTime(opts.exp ?? now + 3600)
        .sign(opts.key ?? privateKey);
    };
    return { sign, otherKey: other.privateKey, fetcher };
  }

  const get = (url: string, headers: Record<string, string> = {}, remoteAddress?: string) =>
    ctx.app.inject({ url, headers, ...(remoteAddress ? { remoteAddress } : {}) });

  it('JWT absent, mal signé, mauvais aud / iss, expiré → 403 ACCESS_DENIED ; valide → requête traitée', async () => {
    const { sign, otherKey, fetcher } = await setup();
    const now = Math.floor(ctx.clock.now.getTime() / 1000);
    const bad: Array<[string, string | undefined]> = [
      ['absent', undefined],
      ['mal signé', await sign({}, { key: otherKey })],
      ['mauvais aud', await sign({}, { aud: 'autre' })],
      ['mauvais iss', await sign({}, { iss: 'https://pirate.cloudflareaccess.com' })],
      ['expiré', await sign({}, { exp: now - 120 })],
      ['illisible', 'abc.def.ghi'],
    ];
    for (const [label, token] of bad) {
      const r = await get('/api/auth/me', token ? { 'cf-access-jwt-assertion': token } : {}, '172.18.0.5');
      expect(r.statusCode, label).toBe(403);
      expect(errorOf(r).code, label).toBe('ACCESS_DENIED');
    }
    // Pages et fichiers statiques aussi.
    expect((await get('/', {}, '172.18.0.5')).statusCode).toBe(403);
    // Expiré depuis moins de 60 s : toléré (horloge).
    const recent = await get('/api/auth/me', { 'cf-access-jwt-assertion': await sign({}, { exp: now - 30 }) }, '172.18.0.5');
    expect(recent.statusCode).toBe(401); // Access OK, puis pas de session
    const valid = await get('/api/auth/me', { 'cf-access-jwt-assertion': await sign() }, '172.18.0.5');
    expect(valid.statusCode).toBe(401);
    // JWKS mis en cache : un seul téléchargement.
    expect(fetcher.calls.filter((c) => c.url.endsWith('/certs'))).toHaveLength(1);
    // Audit des refus limité en fréquence (une entrée par IP / 10 min).
    expect(all(ctx.db, "SELECT ip, details FROM audit_log WHERE event = 'access_denied'")).toEqual([
      { ip: '172.18.0.5', details: '{"reason":"missing"}' },
    ]);
  });

  it('exemptions : /api/health depuis la boucle locale seulement, icônes/manifeste publics, CF_ACCESS_EXEMPT_CIDRS', async () => {
    await setup({ exempt: ['100.64.0.0/10'] });
    expect((await get('/api/health', {}, '127.0.0.1')).statusCode).toBe(200);
    expect((await get('/api/health', {}, '::1')).statusCode).toBe(200);
    expect((await get('/api/health', {}, '172.18.0.5')).statusCode).toBe(403);
    expect((await get('/api/health', { 'cf-connecting-ip': '127.0.0.1' }, '172.18.0.5')).statusCode).toBe(403);
    for (const url of ['/manifest.webmanifest', '/apple-touch-icon.png', '/pwa-192x192.png', '/favicon.svg']) {
      expect((await get(url, {}, '172.18.0.5')).statusCode, url).not.toBe(403);
    }
    expect((await get('/index.html', {}, '172.18.0.5')).statusCode).toBe(403);
    expect((await get('/api/auth/me', {}, '100.100.1.2')).statusCode).toBe(401); // source exemptée : session exigée
    expect((await ctx.app.inject({ method: 'POST', url: '/api/health', remoteAddress: '127.0.0.1' })).statusCode).toBe(403);
  });

  it('e-mail Access lié au compte : la session et la connexion sont refusées si l’e-mail du JWT diffère', async () => {
    const { sign } = await setup();
    const alice = await createAccount(ctx, { username: 'alice' });
    run(ctx.db, "UPDATE users SET access_email = 'alice@example.ch' WHERE id = ?", alice.id);
    const token = createSession(ctx.db, ctx.clock.now, { userId: alice.id, authMethod: 'passkey' });
    const asAlice = await sign({ email: 'Alice@Example.ch' });
    const asMallory = await sign({ email: 'mallory@example.ch' });
    const me = (jwt: string) =>
      ctx.app.inject({ url: '/api/auth/me', headers: { 'cf-access-jwt-assertion': jwt }, cookies: { fw_session: token }, remoteAddress: '172.18.0.5' });
    expect((await me(asAlice)).json<MeResponse>().user.username).toBe('alice');
    const refused = await me(asMallory);
    expect(refused.statusCode).toBe(403);
    expect(errorOf(refused).code).toBe('ACCESS_DENIED');
    // Connexion par mot de passe + TOTP avec le mauvais e-mail : refusée.
    const login = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'cf-access-jwt-assertion': asMallory },
      remoteAddress: '172.18.0.5',
      payload: { username: 'alice', password: alice.password },
    });
    const ticket = login.json<{ ticket: string }>().ticket;
    const totp = await ctx.app.inject({
      method: 'POST',
      url: '/api/auth/login/totp',
      headers: { 'cf-access-jwt-assertion': asMallory },
      remoteAddress: '172.18.0.5',
      payload: { ticket, code: totpCode(ctx, alice.totpSecret!) },
    });
    expect(totp.statusCode).toBe(403);
    expect(errorOf(totp).code).toBe('ACCESS_DENIED');
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'access_denied' AND user_id = ?", alice.id)).toEqual([
      { details: '{"reason":"email_mismatch"}' },
    ]);
  });

  it('sans configuration Access : aucune vérification', async () => {
    ctx = await makeApp();
    expect((await ctx.app.inject({ url: '/api/health', remoteAddress: '203.0.113.9' })).statusCode).toBe(200);
  });
});

describe('en-têtes', () => {
  it('Cache-Control no-store sur /api/*, Permissions-Policy WebAuthn + caméra, pas de HSTS en HTTP', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ url: '/api/health' });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['permissions-policy']).toContain('publickey-credentials-get=(self)');
    expect(res.headers['permissions-policy']).toContain('publickey-credentials-create=(self)');
    expect(res.headers['permissions-policy']).toContain('camera=(self)');
    expect(res.headers['strict-transport-security']).toBeUndefined();
    expect((await ctx.app.inject({ url: '/api/profile' })).headers['cache-control']).toBe('no-store');
    expect((await ctx.app.inject({ url: '/%61pi/profile' })).headers['cache-control']).toBe('no-store');
  });
});

describe('quota IA', () => {
  it('dépassement journalisé (ai_quota_exceeded), une fois par jour', async () => {
    ctx = await makeApp({ aiDailyLimit: 0, anthropicApiKey: 'sk-test' }, { claude: {} as ClaudeClient });
    await createUserWithSession(ctx.app, { username: 'quota' });
    const uid = (ctx.db.prepare("SELECT id FROM users WHERE username = 'quota'").get() as { id: number }).id;
    const deps = ctx.app.deps;
    for (let i = 0; i < 3; i++) await expect(withAiQuota(deps, uid, 'photo', async () => 1)).rejects.toMatchObject({ code: 'AI_QUOTA' });
    expect(all(ctx.db, "SELECT user_id, details FROM audit_log WHERE event = 'ai_quota_exceeded'")).toEqual([
      { user_id: uid, details: '{"feature":"photo","limit":0}' },
    ]);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 24 * 3600_000);
    await expect(withAiQuota(deps, uid, 'photo', async () => 1)).rejects.toMatchObject({ code: 'AI_QUOTA' });
    expect(all(ctx.db, "SELECT id FROM audit_log WHERE event = 'ai_quota_exceeded'")).toHaveLength(2);
  });
});
