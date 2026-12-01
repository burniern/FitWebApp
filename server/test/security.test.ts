import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';
import { CONTENT_SECURITY_POLICY } from '../src/plugins/security';
import { createUserWithSession, makeApp } from './helpers';

const PUBLIC = new Set(['GET /api/health', 'HEAD /api/health', 'POST /api/auth/login']);

/** Liste « MÉTHODE /chemin » à partir de l'arbre de `printRoutes({ commonPrefix: false })`. */
function registeredRoutes(app: FastifyInstance): Array<{ method: string; path: string }> {
  const out: Array<{ method: string; path: string }> = [];
  const stack: string[] = [];
  for (const line of app.printRoutes({ commonPrefix: false }).split('\n')) {
    const m = /^([│├└─\s]*)(\S+) \(([^)]+)\)/.exec(line);
    if (!m) continue;
    const depth = Math.round(m[1]!.length / 4) - 1;
    stack.length = depth;
    const path = stack.join('') + m[2]!;
    stack.push(m[2]!);
    for (const method of m[3]!.split(',').map((s) => s.trim())) out.push({ method, path });
  }
  return out;
}

function concrete(path: string): string {
  return path
    .replace(':date', '2026-12-01')
    .replace(':code', '7610000000000')
    .replace(/:[a-zA-Z]+/g, '1');
}

describe('sécurité : toutes les routes protégées', () => {
  it('chaque route /api enregistrée (hors santé et connexion) répond 401 sans session', async () => {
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
    expect(headers['content-security-policy']).toBe(CONTENT_SECURITY_POLICY);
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
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Erreur interne du serveur.' } });
    expect(res.body).not.toMatch(/secret|stack|at /);
  });
});
