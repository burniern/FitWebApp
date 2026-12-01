import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError } from '../../shared/types';
import { createUserWithSession, makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

function makeWebDist(): string {
  const dir = mkdtempSync(join(tmpdir(), 'fw-web-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>FitWebApp</title>');
  writeFileSync(join(dir, 'sw.js'), 'self.addEventListener("push", () => {});');
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1);');
  return dir;
}

describe('service statique et repli SPA', () => {
  it('sert index.html à la racine et pour les routes SPA, sans cache', async () => {
    ctx = await makeApp({ webDistDir: makeWebDist() });
    const root = await ctx.app.inject({ method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('FitWebApp');
    expect(root.headers['cache-control']).toBe('no-cache');

    const spa = await ctx.app.inject({ method: 'GET', url: '/journal/2026-12-01' });
    expect(spa.statusCode).toBe(200);
    expect(spa.headers['content-type']).toContain('text/html');
    expect(spa.body).toContain('FitWebApp');
    expect(spa.headers['cache-control']).toBe('no-cache');
  });

  it('sw.js sans cache, assets hachés en cache long', async () => {
    ctx = await makeApp({ webDistDir: makeWebDist() });
    const sw = await ctx.app.inject({ method: 'GET', url: '/sw.js' });
    expect(sw.statusCode).toBe(200);
    expect(sw.headers['cache-control']).toBe('no-cache');
    const asset = await ctx.app.inject({ method: 'GET', url: '/assets/index-abc123.js' });
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('pas de repli SPA pour un fichier manquant ni pour l’API', async () => {
    ctx = await makeApp({ webDistDir: makeWebDist() });
    expect((await ctx.app.inject({ method: 'GET', url: '/assets/absent.js' })).statusCode).toBe(404);
    const token = await createUserWithSession(ctx.app);
    const api = await ctx.app.inject({ method: 'GET', url: '/api/rien', cookies: { fw_session: token } });
    expect(api.statusCode).toBe(404);
    expect(api.json<ApiError>().error.code).toBe('NOT_FOUND');
  });

  it('sans frontend compilé : 404 JSON', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/journal' });
    expect(res.statusCode).toBe(404);
    expect(res.json<ApiError>().error.code).toBe('NOT_FOUND');
  });

  it('/media/exercises/* servi depuis DATA_DIR/exercises avec session', async () => {
    ctx = await makeApp();
    mkdirSync(join(ctx.config.dataDir, 'exercises', 'Squat'), { recursive: true });
    writeFileSync(join(ctx.config.dataDir, 'exercises', 'Squat', '0.jpg'), 'JPEG');
    const token = await createUserWithSession(ctx.app);
    const img = await ctx.app.inject({ method: 'GET', url: '/media/exercises/Squat/0.jpg', cookies: { fw_session: token } });
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/jpeg');
    expect(img.body).toBe('JPEG');
    const missing = await ctx.app.inject({ method: 'GET', url: '/media/exercises/x/9.jpg', cookies: { fw_session: token } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ApiError>().error.code).toBe('NOT_FOUND');
  });
});
