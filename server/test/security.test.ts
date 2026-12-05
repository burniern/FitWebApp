import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY, contentSecurityPolicy } from '../src/plugins/security';
import { recipeImageCspSources } from '../src/services/recipeImageHosts';
import { createUserWithSession, makeApp, makeConfig } from './helpers';
import { registeredRoutes } from './routes.helpers';

/** Routes publiques (docs/SECURITE.md) : santé, connexion, invitations et réinitialisations par jeton. */
const PUBLIC = new Set([
  'GET /api/health',
  'HEAD /api/health',
  // Phase 16 : état de préparation (états seulement, test/monitoring.test.ts).
  'GET /api/health/ready',
  'HEAD /api/health/ready',
  'POST /api/auth/login',
  'POST /api/auth/login/totp',
  'POST /api/auth/passkey/login/options',
  'POST /api/auth/passkey/login/verify',
  'GET /api/invitations/:token',
  'HEAD /api/invitations/:token',
  'POST /api/invitations/accept',
  'GET /api/reset/:token',
  'HEAD /api/reset/:token',
  'POST /api/reset/accept',
  'GET /api/public/config',
  'HEAD /api/public/config',
  'POST /api/auth/signup',
  'POST /api/auth/email/verify',
  'POST /api/auth/password/forgot',
  'POST /api/auth/password/reset',
  // Phase 15 : webhook Stripe, authentifié par sa signature (test/donations.test.ts).
  'POST /api/webhooks/stripe',
]);

function concrete(path: string): string {
  return path
    .replace(':date', '2026-12-01')
    .replace(':code', '7610000000000')
    .replace(/:[a-zA-Z]+/g, '1');
}

describe('sécurité : toutes les routes protégées', () => {
  it('chaque route /api enregistrée (hors routes publiques listées) répond 401 sans session', async () => {
    const { app } = await makeApp();
    await app.ready();
    const routes = registeredRoutes(app).filter((r) => r.path.startsWith('/api'));
    // Garde-fou : l'analyse de l'arbre doit trouver l'essentiel des routes.
    expect(routes.length).toBeGreaterThan(60);
    expect(routes).toContainEqual({ method: 'POST', path: '/api/meal-favorites/:id/log' });
    const unprotected: string[] = [];
    for (const r of routes) {
      const key = `${r.method} ${r.path}`;
      if (PUBLIC.has(key)) continue;
      const res = await app.inject({
        method: r.method as 'GET',
        url: concrete(r.path),
        ...(r.method === 'GET' || r.method === 'HEAD' || r.method === 'DELETE' ? {} : { payload: {} }),
      });
      if (res.statusCode !== 401) unprotected.push(`${key} → ${res.statusCode}`);
    }
    expect(unprotected).toEqual([]);
  });

  it('les images d’exercices exigent aussi la session', async () => {
    const { app, config } = await makeApp();
    mkdirSync(join(config.dataDir, 'exercises', 'Squat'), { recursive: true });
    writeFileSync(join(config.dataDir, 'exercises', 'Squat', '0.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
    expect((await app.inject({ url: '/media/exercises/Squat/0.jpg' })).statusCode).toBe(401);
    const cookie = await createUserWithSession(app);
    expect((await app.inject({ url: '/media/exercises/Squat/0.jpg', cookies: { fw_session: cookie } })).statusCode).toBe(200);
  });
});

describe('sécurité : en-têtes', () => {
  const expectHeaders = (headers: Record<string, unknown>) => {
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('same-origin');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toBe(contentSecurityPolicy({ imageSources: recipeImageCspSources(makeConfig().recipeSites) }));
  };

  it('présents sur l’API, les erreurs 401/404 et le frontend', async () => {
    const webDistDir = mkdtempSync(join(tmpdir(), 'fw-web-'));
    writeFileSync(join(webDistDir, 'index.html'), '<!doctype html><title>FitWebApp</title>');
    const { app } = await makeApp({ webDistDir });
    expectHeaders((await app.inject({ url: '/api/health' })).headers);
    expectHeaders((await app.inject({ url: '/api/profile' })).headers);
    const cookie = await createUserWithSession(app);
    expectHeaders((await app.inject({ url: '/api/inconnue', cookies: { fw_session: cookie } })).headers);
    const page = await app.inject({ url: '/journal' });
    expect(page.statusCode).toBe(200);
    expectHeaders(page.headers);
  });

  it('CSP phase 10 : photos des recettes depuis les sites autorisés et leurs hôtes d’images ; Turnstile si configuré', async () => {
    const { app } = await makeApp({ recipeSites: ['marmiton.org', 'bettybossi.ch'] });
    const csp = String((await app.inject({ url: '/api/health' })).headers['content-security-policy']);
    const img = csp.split('; ').find((d) => d.startsWith('img-src'))!;
    expect(img).toBe("img-src 'self' data: blob: https://*.bettybossi.ch https://*.marmiton.org https://assets.afcdn.com https://bettybossi.ch https://marmiton.org");
    expect(csp).not.toContain('challenges.cloudflare.com');
    const t = await makeApp({ turnstile: { siteKey: 's', secretKey: 'k' } });
    const csp2 = String((await t.app.inject({ url: '/api/health' })).headers['content-security-policy']);
    expect(csp2).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(csp2).toContain('frame-src https://challenges.cloudflare.com');
    expect(csp2).not.toContain('unsafe-inline');
  });

  it('CSP : sources limitées à l’application, caméra et aperçu photo autorisés', () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self'");
    expect(CONTENT_SECURITY_POLICY).not.toContain('unsafe-eval');
    expect(CONTENT_SECURITY_POLICY).toContain("img-src 'self' data: blob:");
    expect(CONTENT_SECURITY_POLICY).toContain("media-src 'self' blob:");
    expect(CONTENT_SECURITY_POLICY).toContain("worker-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("frame-ancestors 'none'");
  });
});

describe('sécurité : robustesse', () => {
  it('corps JSON trop volumineux → 413 en français', async () => {
    const { app } = await makeApp();
    const cookie = await createUserWithSession(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/foods',
      cookies: { fw_session: cookie },
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ name: 'x'.repeat(3 * 1024 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.message).toMatch(/volumineux/);
  });

  it('erreur interne : message générique, aucune pile ni détail technique', async () => {
    const { app } = await makeApp();
    app.get('/api/boum-test', async () => {
      throw new Error('détail secret SELECT * FROM auth_sessions');
    });
    const cookie = await createUserWithSession(app);
    const res = await app.inject({ url: '/api/boum-test', cookies: { fw_session: cookie } });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Erreur interne du serveur.', key: 'internal' } });
    expect(res.body).not.toMatch(/secret|stack|at /);
  });
});
