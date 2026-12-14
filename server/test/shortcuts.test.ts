/**
 * Phase 21 : jetons d'accès personnels des Raccourcis iPhone (docs/SECURITE.md §6).
 * Jeton 256 bits affiché une fois, haché en base, portées minimales, révocation, expiration, dernière utilisation,
 * limites de débit, journal d'audit, routes dédiées uniquement, jamais de cookie, user_id toujours celui du jeton.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ShortcutToken, ShortcutTokenCreated } from '../../shared/types';
import { all, get, run } from '../src/db/index';
import { CSRF_EXEMPT_ROUTES } from '../src/plugins/csrf';
import { PUBLIC_ROUTES } from '../src/plugins/auth';
import { SHORTCUT_ROUTES, TOKEN_REQUESTS_PER_WINDOW } from '../src/routes/shortcuts';
import { sha256Hex } from '../src/services/crypto';
import { request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
let A: ReturnType<typeof request>;
let uid: number;

beforeEach(async () => {
  ctx = await makeApp();
  A = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice', reauth: true }));
  uid = userIdByName(ctx.db, 'alice');
});
afterEach(async () => {
  await ctx.app.close();
});

async function createToken(scopes: string[] = ['water:write', 'weight:write', 'steps:write', 'wellbeing:write'], days = 90): Promise<ShortcutTokenCreated> {
  const res = await A('POST', '/api/shortcut-tokens', { name: 'iPhone de Alice', scopes, expires_days: days });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<ShortcutTokenCreated>();
}

const call = (url: string, token: string | null, payload: object, extra: Record<string, string> = {}) =>
  ctx.app.inject({
    method: 'POST',
    url,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra },
    payload,
  });

describe('création et gestion des jetons', () => {
  it('jeton de 256 bits affiché une seule fois, seul son SHA-256 est stocké', async () => {
    const { token, item } = await createToken();
    expect(token).toMatch(/^fwa_[A-Za-z0-9_-]{43}$/);
    expect(item).toMatchObject({ name: 'iPhone de Alice', prefix: token.slice(0, 8), status: 'active', use_count: 0, last_used_at: null });
    expect(item.scopes).toEqual(['water:write', 'weight:write', 'steps:write', 'wellbeing:write']);
    expect(Date.parse(item.expires_at) - Date.parse(item.created_at)).toBe(90 * 86_400_000);
    const row = get<{ token_hash: string }>(ctx.db, 'SELECT token_hash FROM shortcut_tokens WHERE id = ?', item.id)!;
    expect(row.token_hash).toBe(sha256Hex(token));
    // Le jeton en clair n'apparaît plus jamais : ni dans la liste, ni dans l'export, ni dans le journal d'audit.
    const list = await A('GET', '/api/shortcut-tokens');
    expect(list.body).not.toContain(token);
    expect(list.body).not.toContain(row.token_hash);
    const exp = await A('GET', '/api/account/export');
    expect(exp.statusCode).toBe(200);
    expect(exp.body).not.toContain(token);
    expect(exp.body).not.toContain(row.token_hash);
    expect(exp.json<{ data: { shortcut_tokens: unknown[] } }>().data.shortcut_tokens).toHaveLength(1);
    const auditRows = all<{ details: string }>(ctx.db, "SELECT details FROM audit_log WHERE event = 'shortcut_token_created'");
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]!.details).not.toContain(token.slice(4));
  });

  it('réauthentification exigée pour créer un jeton', async () => {
    const B = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    const res = await B('POST', '/api/shortcut-tokens', { name: 'x', scopes: ['water:write'], expires_days: 30 });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('REAUTH_REQUIRED');
  });

  it('validation : nom, portées connues, durée de validité autorisée, schéma strict', async () => {
    const bad = [
      { name: '', scopes: ['water:write'], expires_days: 30 },
      { name: '<b>', scopes: ['water:write'], expires_days: 30 },
      { name: 'x', scopes: [], expires_days: 30 },
      { name: 'x', scopes: ['weight:read'], expires_days: 30 },
      { name: 'x', scopes: ['admin'], expires_days: 30 },
      { name: 'x', scopes: ['water:write'], expires_days: 3650 },
      { name: 'x', scopes: ['water:write'], expires_days: 30, user_id: 1 },
    ];
    for (const b of bad) expect((await A('POST', '/api/shortcut-tokens', b)).statusCode, JSON.stringify(b)).toBe(400);
  });

  it('10 jetons actifs au plus ; révocation (204, idempotente pour son propriétaire)', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 10; i++) ids.push((await createToken(['water:write'], 30)).item.id);
    const over = await A('POST', '/api/shortcut-tokens', { name: 'x', scopes: ['water:write'], expires_days: 30 });
    expect(over.statusCode).toBe(409);
    expect(over.json<{ error: { key: string } }>().error.key).toBe('shortcut_max_tokens');
    expect((await A('DELETE', `/api/shortcut-tokens/${ids[0]}`)).statusCode).toBe(204);
    expect((await A('DELETE', `/api/shortcut-tokens/${ids[0]}`)).statusCode).toBe(204);
    expect((await A('DELETE', '/api/shortcut-tokens/999999')).statusCode).toBe(404);
    const list = (await A('GET', '/api/shortcut-tokens')).json<ShortcutToken[]>();
    expect(list.find((t) => t.id === ids[0])?.status).toBe('revoked');
    expect((await A('POST', '/api/shortcut-tokens', { name: 'x', scopes: ['water:write'], expires_days: 30 })).statusCode).toBe(201);
    expect(all(ctx.db, "SELECT id FROM audit_log WHERE event = 'shortcut_token_revoked'")).toHaveLength(1);
  });
});

describe('appels des Raccourcis', () => {
  it('eau, poids, pas, bien-être : écriture chez le propriétaire, réponse sans donnée lue', async () => {
    const { token, item } = await createToken();
    let res = await call('/api/shortcuts/water', token, { ml: 250 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ ok: true, message: '250 ml d’eau ajoutés.' });
    res = await call('/api/shortcuts/water', token, { fl_oz: 8 });
    expect(res.statusCode).toBe(200);
    expect(all(ctx.db, 'SELECT date, ml FROM water_entries WHERE user_id = ?', uid)).toEqual([
      { date: '2026-12-01', ml: 250 },
      { date: '2026-12-01', ml: 237 },
    ]);
    res = await call('/api/shortcuts/weight', token, { kg: 72.4 });
    expect(res.json<{ message: string }>().message).toBe('Poids noté : 72,4 kg.');
    res = await call('/api/shortcuts/weight', token, { lb: 160 });
    expect(get(ctx.db, 'SELECT weight_kg FROM weights WHERE user_id = ?', uid)).toEqual({ weight_kg: 72.57 });
    // Raccourcis envoie parfois « 8234.0 » : arrondi.
    res = await call('/api/shortcuts/steps', token, { steps: 8234.4 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<{ message: string }>().message).toMatch(/^8.234 pas notés pour le 1(er)? décembre\.$/u);
    res = await call('/api/shortcuts/steps', token, { steps: 5000, date: '2026-11-28' });
    expect(res.statusCode).toBe(200);
    res = await call('/api/shortcuts/wellbeing', token, { sleep_min: 430, mood: 4, systolic: 122, diastolic: 78, pulse: 61 });
    expect(res.statusCode, res.body).toBe(200);
    expect(get(ctx.db, 'SELECT steps, sleep_min, mood FROM wellbeing_days WHERE user_id = ? AND date = ?', uid, '2026-12-01')).toEqual({ steps: 8234, sleep_min: 430, mood: 4 });
    expect(get(ctx.db, 'SELECT systolic, diastolic, pulse FROM blood_pressure WHERE user_id = ?', uid)).toEqual({ systolic: 122, diastolic: 78, pulse: 61 });
    // Dernière utilisation et compteur.
    const t = (await A('GET', '/api/shortcut-tokens')).json<ShortcutToken[]>().find((x) => x.id === item.id)!;
    expect(t.use_count).toBe(7);
    expect(t.last_used_at).toBe(ctx.clock.now.toISOString());
    // Journal d'audit : portée seulement, jamais la valeur.
    const used = all<{ details: string }>(ctx.db, "SELECT details FROM audit_log WHERE event = 'shortcut_used' AND user_id = ?", uid);
    expect(used).toHaveLength(7);
    expect(used.map((u) => u.details).join()).not.toMatch(/8234|430|122/);
  });

  it('réponse dans la langue du compte', async () => {
    const { token } = await createToken();
    await A('PUT', '/api/account/preferences', { locale: 'de' });
    const res = await call('/api/shortcuts/water', token, { ml: 300 });
    expect(res.json<{ message: string }>().message).toBe('300 ml Wasser hinzugefügt.');
  });

  it('jeton absent, mal formé, inconnu, révoqué ou expiré → 401 ; cookie seul → 401', async () => {
    const { token, item } = await createToken(['water:write'], 30);
    const cookie = await createUserWithSession(ctx.app, { username: 'carla' });
    expect((await call('/api/shortcuts/water', null, { ml: 250 })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/shortcuts/water', cookies: { fw_session: cookie }, payload: { ml: 250 } })).statusCode).toBe(401);
    expect((await call('/api/shortcuts/water', 'fwa_court', { ml: 250 })).statusCode).toBe(401);
    expect((await call('/api/shortcuts/water', `fwa_${'A'.repeat(43)}`, { ml: 250 })).statusCode).toBe(401);
    expect((await call('/api/shortcuts/water', null, { ml: 250 }, { authorization: `Basic ${token}` })).statusCode).toBe(401);
    // Jeton passé en cookie ou en paramètre : jamais lu.
    expect((await ctx.app.inject({ method: 'POST', url: '/api/shortcuts/water', cookies: { fw_session: token }, payload: { ml: 1 } })).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: 'POST', url: `/api/shortcuts/water?token=${token}`, payload: { ml: 1 } })).statusCode).toBe(401);
    // Expiré : 30 jours plus tard.
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 30 * 86_400_000 + 1000);
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(401);
    ctx.clock.now = new Date('2026-12-01T10:00:00Z');
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(200);
    // Révoqué.
    await A('DELETE', `/api/shortcut-tokens/${item.id}`);
    const res = await call('/api/shortcuts/water', token, { ml: 250 });
    expect(res.statusCode).toBe(401);
    expect(res.json<{ error: { code: string } }>().error.code).toBe('UNAUTHORIZED');
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM water_entries')).toEqual({ n: 1 });
  });

  it('mauvaise portée → 403, rien n’est écrit ; aucune portée de lecture', async () => {
    const { token } = await createToken(['water:write'], 30);
    for (const [url, body] of [
      ['/api/shortcuts/weight', { kg: 70 }],
      ['/api/shortcuts/steps', { steps: 1000 }],
      ['/api/shortcuts/wellbeing', { mood: 3 }],
    ] as const) {
      const res = await call(url, token, body);
      expect(res.statusCode, url).toBe(403);
      expect(res.json<{ error: { code: string } }>().error.code).toBe('FORBIDDEN');
    }
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights')).toEqual({ n: 0 });
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM wellbeing_days')).toEqual({ n: 0 });
    // Aucune route GET sous /api/shortcuts.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/shortcuts/water', headers: { authorization: `Bearer ${token}` } })).statusCode).not.toBe(200);
  });

  it('changement du mot de passe : tous les jetons actifs sont révoqués (reprise du compte)', async () => {
    const { token } = await createToken(['water:write'], 30);
    const { token: other } = await createToken(['steps:write'], 90);
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(200);
    const res = await A('POST', '/api/account/password', { current_password: 'x', new_password: 'une nouvelle phrase solide' });
    expect(res.statusCode, res.body).toBe(204);
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(401);
    expect((await call('/api/shortcuts/steps', other, { steps: 1000 })).statusCode).toBe(401);
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM shortcut_tokens WHERE user_id = ? AND revoked_at IS NULL', uid)).toEqual({ n: 0 });
    const details = get<{ details: string }>(ctx.db, "SELECT details FROM audit_log WHERE event = 'password_changed'")!.details;
    expect(JSON.parse(details)).toMatchObject({ shortcuts_revoked: 2 });
  });

  it('compte désactivé ou consentement retiré → 401', async () => {
    const { token } = await createToken(['water:write'], 30);
    run(ctx.db, "UPDATE users SET status = 'disabled' WHERE id = ?", uid);
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(401);
    run(ctx.db, "UPDATE users SET status = 'active', consent_version = NULL WHERE id = ?", uid);
    expect((await call('/api/shortcuts/water', token, { ml: 250 })).statusCode).toBe(401);
  });

  it('validation des valeurs (bornes, champs inconnus, user_id refusé)', async () => {
    const { token } = await createToken();
    const bad: Array<[string, object]> = [
      ['/api/shortcuts/water', { ml: 0 }],
      ['/api/shortcuts/water', { ml: 5000 }],
      ['/api/shortcuts/water', { ml: 250, fl_oz: 8 }],
      ['/api/shortcuts/water', { ml: '250' }],
      ['/api/shortcuts/weight', { kg: 10 }],
      // 66 lb = 29,94 kg : sous la borne de 30 kg de la saisie en kg.
      ['/api/shortcuts/weight', { lb: 66 }],
      ['/api/shortcuts/weight', { kg: 70, user_id: 2 }],
      ['/api/shortcuts/steps', { steps: -1 }],
      ['/api/shortcuts/steps', { steps: 1000, date: '2026-12-02' }],
      ['/api/shortcuts/steps', { steps: 1000, date: '2026-11-01' }],
      ['/api/shortcuts/wellbeing', {}],
      ['/api/shortcuts/wellbeing', { systolic: 120 }],
      ['/api/shortcuts/wellbeing', { systolic: 80, diastolic: 90 }],
      ['/api/shortcuts/wellbeing', { mood: 9 }],
    ];
    for (const [url, body] of bad) expect((await call(url, token, body)).statusCode, `${url} ${JSON.stringify(body)}`).toBe(400);
    // Corps trop volumineux (> 4 Kio).
    const big = await call('/api/shortcuts/water', token, { ml: 250, pad: 'x'.repeat(5000) });
    expect(big.statusCode).toBe(413);
  });

  it('limites de débit : par jeton et par IP pour les échecs', async () => {
    const { token } = await createToken(['water:write'], 30);
    for (let i = 0; i < TOKEN_REQUESTS_PER_WINDOW; i++) expect((await call('/api/shortcuts/water', token, { ml: 10 })).statusCode).toBe(200);
    expect((await call('/api/shortcuts/water', token, { ml: 10 })).statusCode).toBe(429);
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 11 * 60_000);
    expect((await call('/api/shortcuts/water', token, { ml: 10 })).statusCode).toBe(200);
    // Devinette de jetons : 20 échecs par IP puis 429.
    const codes: number[] = [];
    for (let i = 0; i < 22; i++) codes.push((await call('/api/shortcuts/water', `fwa_${String(i).padStart(43, 'x')}`, { ml: 1 })).statusCode);
    expect(codes.slice(0, 19).every((c) => c === 401)).toBe(true);
    expect(codes.at(-1)).toBe(429);
  });
});

describe('surface : routes dédiées uniquement', () => {
  it('les routes des Raccourcis sont publiques (sans session) et exemptées du contrôle CSRF, et elles seules', () => {
    for (const r of SHORTCUT_ROUTES) {
      expect(PUBLIC_ROUTES.has(r), r).toBe(true);
      expect(CSRF_EXEMPT_ROUTES.has(`POST ${r}`), r).toBe(true);
    }
    expect([...CSRF_EXEMPT_ROUTES].filter((r) => r.includes('shortcut'))).toHaveLength(SHORTCUT_ROUTES.length);
    expect([...PUBLIC_ROUTES].filter((r) => r.includes('shortcut'))).toEqual([...SHORTCUT_ROUTES]);
  });
});
