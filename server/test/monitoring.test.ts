import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ReadinessResponse } from '../../shared/types';
import { ConfigError, loadConfig } from '../src/config';
import { openDb, run, setMeta, type Db } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { META_BACKUP_ERROR, META_BACKUP_OK } from '../src/services/backup';
import { isAllowedPingUrl, pingTarget, sendPing } from '../src/services/healthPing';
import {
  LITESTREAM_META_DIR,
  alertSuperadmins,
  computeReadiness,
  monitorTick,
  onBackupResult,
  publicReadiness,
  type MonitorDeps,
} from '../src/services/monitoring';
import { upsertSubscription } from '../src/services/push';
import type { FetchFn, PushSender } from '../src/types';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

const GIB = 1024 ** 3;
const bigDisk = () => ({ freeBytes: 500 * GIB, totalBytes: 1000 * GIB });
const NOW = new Date('2026-12-05T12:00:00Z');

function freshDb(): Db {
  const db = openDb(':memory:');
  migrate(db);
  return db;
}

function tmpData(): string {
  return mkdtempSync(join(tmpdir(), 'fw-mon-'));
}

/** fetch simulé : enregistre les URL et options, répond 200 (ou lève si `fail`). */
function mockFetch(fail = false) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
  const fetchFn = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    if (fail) throw new Error('réseau indisponible');
    return new Response('OK', { status: 200 });
  }) as FetchFn;
  return { fetchFn, calls };
}

describe('ping de supervision (healthPing)', () => {
  it('liste d’hôtes autorisés : hc-ping.com en https, hôtes ajoutés (http seulement pour eux)', () => {
    expect(isAllowedPingUrl('https://hc-ping.com/0f1e2d3c-uuid', [])).toBe(true);
    expect(isAllowedPingUrl('http://hc-ping.com/x', [])).toBe(false);
    expect(isAllowedPingUrl('https://evil.example/x', [])).toBe(false);
    expect(isAllowedPingUrl('https://hc-ping.com.evil.example/x', [])).toBe(false);
    expect(isAllowedPingUrl('https://user:pass@hc-ping.com/x', [])).toBe(false);
    expect(isAllowedPingUrl('ftp://hc-ping.com/x', [])).toBe(false);
    expect(isAllowedPingUrl('pas une url', [])).toBe(false);
    expect(isAllowedPingUrl('http://192.168.1.10:3001/api/push/abc', [])).toBe(false);
    expect(isAllowedPingUrl('http://192.168.1.10:3001/api/push/abc', ['192.168.1.10'])).toBe(true);
    expect(isAllowedPingUrl('https://kuma.example.ch/api/push/abc', ['Kuma.Example.ch'])).toBe(true);
    // Une redirection DNS vers un autre hôte n'est pas possible à travers la liste : seul le nom compte.
    expect(isAllowedPingUrl('https://169.254.169.254/latest', [])).toBe(false);
  });

  it('URL appelée : Healthchecks (/fail) et Uptime Kuma (status=up|down)', () => {
    expect(pingTarget('https://hc-ping.com/abc', 'success')).toBe('https://hc-ping.com/abc');
    expect(pingTarget('https://hc-ping.com/abc/', 'fail')).toBe('https://hc-ping.com/abc/fail');
    expect(pingTarget('http://192.168.1.10:3001/api/push/Tok3n', 'success')).toBe('http://192.168.1.10:3001/api/push/Tok3n?status=up&msg=OK');
    expect(pingTarget('http://192.168.1.10:3001/api/push/Tok3n?status=up', 'fail')).toBe(
      'http://192.168.1.10:3001/api/push/Tok3n?status=down&msg=fail',
    );
  });

  it('sendPing : GET sans corps, redirections refusées, hôte non autorisé jamais contacté, erreurs absorbées', async () => {
    const ok = mockFetch();
    expect(await sendPing(ok.fetchFn, 'https://hc-ping.com/abc', 'fail', [])).toEqual({ ok: true, status: 200 });
    expect(ok.calls).toHaveLength(1);
    expect(ok.calls[0]!.url).toBe('https://hc-ping.com/abc/fail');
    expect(ok.calls[0]!.init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(ok.calls[0]!.init?.body).toBeUndefined();
    expect(ok.calls[0]!.init?.signal).toBeInstanceOf(AbortSignal);

    const refused = mockFetch();
    expect(await sendPing(refused.fetchFn, 'https://evil.example/x', 'success', [])).toEqual({ ok: false, status: null });
    expect(refused.calls).toHaveLength(0);

    const down = mockFetch(true);
    expect(await sendPing(down.fetchFn, 'https://hc-ping.com/abc', 'success', [])).toEqual({ ok: false, status: null });
  });

  it('configuration : URL validée au démarrage, facultative', () => {
    const base = { APP_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'), WEB_DIST_DIR: '/inexistant' };
    expect(loadConfig(base).monitoring).toEqual({ pingUrl: null, backupPingUrl: null, allowedHosts: [], intervalMs: 300_000 });
    expect(loadConfig(base).backupRetentionDays).toBe(14);
    const c = loadConfig({
      ...base,
      HEALTHCHECK_PING_URL: 'https://hc-ping.com/abc',
      HEALTHCHECK_BACKUP_PING_URL: 'http://192.168.1.10:3001/api/push/xyz',
      HEALTHCHECK_ALLOWED_HOSTS: '192.168.1.10',
      HEALTHCHECK_PING_INTERVAL_MIN: '10',
      BACKUP_RETENTION_DAYS: '30',
    });
    expect(c.monitoring).toEqual({
      pingUrl: 'https://hc-ping.com/abc',
      backupPingUrl: 'http://192.168.1.10:3001/api/push/xyz',
      allowedHosts: ['192.168.1.10'],
      intervalMs: 600_000,
    });
    expect(c.backupRetentionDays).toBe(30);
    expect(() => loadConfig({ ...base, HEALTHCHECK_PING_URL: 'https://evil.example/x' })).toThrow(/HEALTHCHECK_PING_URL refusée/);
    expect(() => loadConfig({ ...base, HEALTHCHECK_PING_URL: 'http://hc-ping.com/x' })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, HEALTHCHECK_ALLOWED_HOSTS: 'http://kuma:3001' })).toThrow(/HEALTHCHECK_ALLOWED_HOSTS/);
    expect(() => loadConfig({ ...base, HEALTHCHECK_PING_INTERVAL_MIN: '0' })).toThrow(/HEALTHCHECK_PING_INTERVAL_MIN/);
    expect(() => loadConfig({ ...base, BACKUP_RETENTION_DAYS: '0' })).toThrow(/BACKUP_RETENTION_DAYS/);
  });
});

describe('état de préparation (computeReadiness)', () => {
  const input = (db: Db, dataDir: string, extra: Partial<Parameters<typeof computeReadiness>[0]> = {}) => ({
    db,
    dataDir,
    now: NOW,
    startedAt: new Date(NOW.getTime() - 60_000),
    expectedMigration: 1,
    disk: bigDisk,
    ...extra,
  });

  it('installation neuve : tout va bien, réplication non utilisée', () => {
    const r = computeReadiness(input(freshDb(), tmpData()));
    expect(r.checks).toEqual({ database: 'ok', migrations: 'ok', disk: 'ok', backup: 'ok', replication: 'disabled' });
    expect(r).toMatchObject({ ok: true, status: 'ok' });
  });

  it('migrations en retard, base fermée → échec', () => {
    const db = freshDb();
    expect(computeReadiness(input(db, tmpData(), { expectedMigration: 999 })).checks.migrations).toBe('fail');
    db.close();
    const r = computeReadiness(input(db, tmpData()));
    expect(r.checks.database).toBe('fail');
    expect(r.ok).toBe(false);
  });

  it('disque : avertissement sous 10 % ou 5 Gio, échec sous 3 % ou 1 Gio, erreur de lecture = échec', () => {
    const db = freshDb();
    const dir = tmpData();
    expect(computeReadiness(input(db, dir, { disk: () => ({ freeBytes: 80 * GIB, totalBytes: 1000 * GIB }) })).checks.disk).toBe('warn');
    expect(computeReadiness(input(db, dir, { disk: () => ({ freeBytes: 4 * GIB, totalBytes: 10 * GIB }) })).checks.disk).toBe('warn');
    expect(computeReadiness(input(db, dir, { disk: () => ({ freeBytes: 20 * GIB, totalBytes: 1000 * GIB }) })).checks.disk).toBe('fail');
    expect(computeReadiness(input(db, dir, { disk: () => ({ freeBytes: 0.5 * GIB, totalBytes: 2 * GIB }) })).checks.disk).toBe('fail');
    const warn = computeReadiness(input(db, dir, { disk: () => ({ freeBytes: 80 * GIB, totalBytes: 1000 * GIB }) }));
    expect(warn).toMatchObject({ ok: true, status: 'degraded' });
    const broken = computeReadiness(input(db, dir, { disk: () => { throw new Error('EIO'); } }));
    expect(broken.checks.disk).toBe('fail');
  });

  it('sauvegarde : âge de la copie, échec enregistré, absence après 27 h de fonctionnement', () => {
    const db = freshDb();
    const dir = tmpData();
    mkdirSync(join(dir, 'backups'));
    const file = join(dir, 'backups', 'fitwebapp-2026-12-05.db');
    writeFileSync(file, '');
    const at = (hoursAgo: number) => {
      const t = new Date(NOW.getTime() - hoursAgo * 3600_000);
      utimesSync(file, t, t);
    };
    at(10);
    expect(computeReadiness(input(db, dir)).checks.backup).toBe('ok');
    at(40);
    expect(computeReadiness(input(db, dir)).checks.backup).toBe('warn');
    at(60);
    expect(computeReadiness(input(db, dir)).checks.backup).toBe('fail');
    at(10);
    setMeta(db, META_BACKUP_OK, new Date(NOW.getTime() - 10 * 3600_000).toISOString());
    setMeta(db, META_BACKUP_ERROR, new Date(NOW.getTime() - 3600_000).toISOString());
    const failed = computeReadiness(input(db, dir));
    expect(failed.checks.backup).toBe('fail');
    expect(failed.details.backup).toMatchObject({ lastDate: '2026-12-05', count: 1, failedSinceLastSuccess: true });
    setMeta(db, META_BACKUP_OK, NOW.toISOString());
    expect(computeReadiness(input(db, dir)).checks.backup).toBe('ok');

    const none = tmpData();
    expect(computeReadiness(input(freshDb(), none, { startedAt: new Date(NOW.getTime() - 26 * 3600_000) })).checks.backup).toBe('ok');
    expect(computeReadiness(input(freshDb(), none, { startedAt: new Date(NOW.getTime() - 28 * 3600_000) })).checks.backup).toBe('fail');
  });

  it('réplication Litestream : active si son dossier suit les écritures, arrêtée sinon', () => {
    const db = freshDb();
    const dir = tmpData();
    const meta = join(dir, LITESTREAM_META_DIR, 'ltx', '0');
    mkdirSync(meta, { recursive: true });
    const ltx = join(meta, '0000000000000001-0000000000000001.ltx');
    writeFileSync(ltx, '');
    const wal = join(dir, 'fitwebapp.db-wal');
    writeFileSync(wal, '');
    const set = (path: string, minutesAgo: number) => {
      const t = new Date(NOW.getTime() - minutesAgo * 60_000);
      utimesSync(path, t, t);
    };
    set(ltx, 2);
    set(wal, 1);
    expect(computeReadiness(input(db, dir)).checks.replication).toBe('ok');
    set(ltx, 60);
    const stale = computeReadiness(input(db, dir));
    expect(stale.checks.replication).toBe('fail');
    expect(stale.details.replication.lagMinutes).toBe(59);
    expect(stale.ok).toBe(false);
    // Aucune écriture depuis le dernier fichier répliqué : rien à répliquer, état normal.
    set(wal, 61);
    expect(computeReadiness(input(db, dir)).checks.replication).toBe('ok');
  });

  it('vue publique : états seulement', () => {
    const r = computeReadiness(input(freshDb(), tmpData()));
    expect(Object.keys(publicReadiness(r)).sort()).toEqual(['checks', 'ok', 'status']);
  });
});

describe('GET /api/health/ready', () => {
  let ctx: TestContext;
  afterEach(async () => {
    await ctx.app.close();
  });

  it('public, sans détail, mis en cache 10 s ; 503 si une vérification échoue', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health/ready' });
    const body = res.json<ReadinessResponse>();
    expect(Object.keys(body).sort()).toEqual(['checks', 'ok', 'status']);
    expect(Object.keys(body.checks).sort()).toEqual(['backup', 'database', 'disk', 'migrations', 'replication']);
    expect(body.checks).toMatchObject({ database: 'ok', migrations: 'ok', backup: 'ok', replication: 'disabled' });
    expect(res.statusCode).toBe(body.ok ? 200 : 503);
    expect(res.headers['cache-control']).toBe('no-store');
    // Aucun chemin, aucune taille, aucune version dans la réponse publique.
    expect(res.body).not.toMatch(/\/tmp|fw-test|backups|9\.9\.9|Gio|\d{4}-\d{2}-\d{2}/);

    // Échec simulé : dossier Litestream ancien alors que la base vient d'être modifiée.
    const meta = join(ctx.config.dataDir, LITESTREAM_META_DIR);
    mkdirSync(meta);
    const old = new Date(ctx.clock.now.getTime() - 3600_000);
    writeFileSync(join(meta, 'x.ltx'), '');
    utimesSync(join(meta, 'x.ltx'), old, old);
    writeFileSync(join(ctx.config.dataDir, 'fitwebapp.db-wal'), '');
    utimesSync(join(ctx.config.dataDir, 'fitwebapp.db-wal'), ctx.clock.now, ctx.clock.now);
    // Encore en cache : même réponse.
    expect((await ctx.app.inject({ method: 'GET', url: '/api/health/ready' })).json<ReadinessResponse>().checks.replication).toBe('disabled');
    ctx.clock.now = new Date(ctx.clock.now.getTime() + 11_000);
    const after = await ctx.app.inject({ method: 'GET', url: '/api/health/ready' });
    expect(after.statusCode).toBe(503);
    expect(after.json<ReadinessResponse>()).toMatchObject({ ok: false, status: 'fail', checks: { replication: 'fail' } });
  });

  it('super admin : message détaillé des sauvegardes (réplication, disque)', async () => {
    ctx = await makeApp();
    await createUserWithSession(ctx.app, { username: 'root' });
    run(ctx.db, "UPDATE users SET role = 'superadmin' WHERE username = 'root'");
    const { backupsMessage } = await import('../src/routes/superadmin');
    const msg = backupsMessage(
      computeReadiness({ db: ctx.db, dataDir: ctx.config.dataDir, now: NOW, startedAt: NOW, expectedMigration: 1, disk: bigDisk }),
    );
    expect(msg).toMatch(/Aucune sauvegarde locale/);
    expect(msg).toMatch(/Litestream\) non configurée/);
    expect(msg).toMatch(/Espace libre : 500 Gio \(50 %\)\./);
  });
});

describe('alertes et boucle de supervision', () => {
  let ctx: TestContext;
  afterEach(async () => {
    await ctx.app.close();
  });

  function mockPush() {
    const sent: Array<{ endpoint: string; payload: { title: string; body: string; tag?: string; url?: string } }> = [];
    const push: PushSender = {
      async send(target, payload) {
        sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) as (typeof sent)[number]['payload'] });
      },
    };
    return { push, sent };
  }

  async function setupSuperadmin(locale = 'fr') {
    ctx = await makeApp();
    await createUserWithSession(ctx.app, { username: 'root' });
    await createUserWithSession(ctx.app, { username: 'simple' });
    const root = userIdByName(ctx.db, 'root');
    const simple = userIdByName(ctx.db, 'simple');
    run(ctx.db, "UPDATE users SET role = 'superadmin' WHERE id = ?", root);
    run(
      ctx.db,
      'INSERT INTO user_preferences (user_id, locale, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET locale = excluded.locale',
      root,
      locale,
      NOW.toISOString(),
    );
    const keys = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };
    upsertSubscription(ctx.db, root, { endpoint: 'https://web.push.apple.com/root', keys }, null, NOW.toISOString());
    upsertSubscription(ctx.db, simple, { endpoint: 'https://web.push.apple.com/simple', keys }, null, NOW.toISOString());
  }

  it('alerte push aux seuls super admins, au plus une fois par 24 h et par motif, dans leur langue', async () => {
    await setupSuperadmin('de');
    const { push, sent } = mockPush();
    const logs: string[] = [];
    const deps = { db: ctx.db, push, tz: 'Europe/Zurich', log: (m: string) => logs.push(m) };
    expect(await alertSuperadmins(deps, 'disk_low', NOW, { free: 4.2 })).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      endpoint: 'https://web.push.apple.com/root',
      payload: { title: 'FitWebApp: Betrieb', body: 'Der Speicherplatz auf dem Server ist fast voll (4.2 % frei).', tag: 'ops-disk_low', url: '/superadmin' },
    });
    expect(await alertSuperadmins(deps, 'disk_low', new Date(NOW.getTime() + 23 * 3600_000))).toBe(0);
    expect(await alertSuperadmins(deps, 'backup_failed', NOW)).toBe(1);
    expect(await alertSuperadmins(deps, 'disk_low', new Date(NOW.getTime() + 25 * 3600_000))).toBe(1);
    expect(logs.filter((l) => l === 'Alerte d’exploitation')).toHaveLength(3);
    // Sans service push : journalisé seulement.
    expect(await alertSuperadmins({ ...deps, push: null }, 'replication_stale', NOW)).toBe(0);
  });

  it('monitorTick : ping « succès » si prêt, « échec » sinon, alerte disque ; onBackupResult : URL dédiée ou URL principale', async () => {
    await setupSuperadmin();
    const { push, sent } = mockPush();
    const f = mockFetch();
    let disk = bigDisk();
    const deps: MonitorDeps = {
      db: ctx.db,
      push,
      tz: 'Europe/Zurich',
      log: () => undefined,
      dataDir: ctx.config.dataDir,
      monitoring: { pingUrl: 'https://hc-ping.com/main', backupPingUrl: null, allowedHosts: [], intervalMs: 300_000 },
      fetch: f.fetchFn,
      now: () => NOW,
      startedAt: NOW,
      expectedMigration: 1,
      disk: () => disk,
    };
    expect((await monitorTick(deps)).ok).toBe(true);
    expect(f.calls.map((c) => c.url)).toEqual(['https://hc-ping.com/main']);
    disk = { freeBytes: 0.5 * GIB, totalBytes: 100 * GIB };
    expect((await monitorTick(deps)).ok).toBe(false);
    expect(f.calls.at(-1)!.url).toBe('https://hc-ping.com/main/fail');
    expect(sent.map((s) => s.payload.tag)).toEqual(['ops-disk_low']);

    await onBackupResult(deps, { ok: true, path: '/data/backups/x.db' });
    expect(f.calls.at(-1)!.url).toBe('https://hc-ping.com/main');
    await onBackupResult({ ...deps, monitoring: { ...deps.monitoring, backupPingUrl: 'https://hc-ping.com/backup' } }, { ok: false, error: 'disque plein' });
    expect(f.calls.at(-1)!.url).toBe('https://hc-ping.com/backup/fail');
    expect(sent.map((s) => s.payload.tag)).toEqual(['ops-disk_low', 'ops-backup_failed']);
    // Le détail de l'erreur n'est jamais transmis au service de supervision.
    expect(f.calls.every((c) => c.init?.body === undefined && !c.url.includes('disque'))).toBe(true);

    // Sans URL : aucun appel réseau.
    const silent = mockFetch();
    await monitorTick({ ...deps, fetch: silent.fetchFn, monitoring: { ...deps.monitoring, pingUrl: null } });
    expect(silent.calls).toHaveLength(0);
  });
});
