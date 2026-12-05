/**
 * Base SQLite en production : mode WAL compatible avec Litestream, arrêt propre (SIGTERM).
 * Un lecteur concurrent qui garde une transaction ouverte simule Litestream (qui lit le WAL en continu).
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { closeDb, get, openDb } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { createShutdown } from '../src/services/lifecycle';

const SERVER_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');

function tmpDb(): string {
  return join(mkdtempSync(join(tmpdir(), 'fw-life-')), 'fitwebapp.db');
}

describe('pragmas de production (compatibilité Litestream)', () => {
  it('WAL persistant, busy_timeout 5 s, synchronous NORMAL, autocheckpoint par défaut, clés étrangères', () => {
    const path = tmpDb();
    const db = openDb(path);
    expect(get<{ journal_mode: string }>(db, 'PRAGMA journal_mode')?.journal_mode).toBe('wal');
    expect(get<{ timeout: number }>(db, 'PRAGMA busy_timeout')?.timeout).toBe(5000);
    expect(get<{ synchronous: number }>(db, 'PRAGMA synchronous')?.synchronous).toBe(1); // NORMAL
    expect(get<{ wal_autocheckpoint: number }>(db, 'PRAGMA wal_autocheckpoint')?.wal_autocheckpoint).toBe(1000);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    db.close();
    // Le mode WAL est enregistré dans le fichier : Litestream le voit même avant le démarrage de l'application.
    const raw = new DatabaseSync(path, { readOnly: true });
    expect((raw.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    raw.close();
  });

  it('un lecteur concurrent (Litestream) n’empêche ni les écritures ni la fermeture ; le WAL n’est pas réinitialisé', () => {
    const path = tmpDb();
    const db = openDb(path);
    migrate(db);
    db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)');
    const reader = new DatabaseSync(path);
    reader.exec('PRAGMA busy_timeout = 1000');
    reader.exec('BEGIN');
    expect((reader.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n).toBe(0);
    // Écritures pendant que le lecteur garde son instantané (comme Litestream entre deux synchronisations).
    const ins = db.prepare('INSERT INTO t (v) VALUES (?)');
    for (let i = 0; i < 3000; i++) ins.run('x'.repeat(100));
    const walBefore = statSync(`${path}-wal`).size;
    const result = closeDb(db);
    // Point de contrôle PASSIVE : ne bloque pas, n'échoue pas, ne recopie que ce que le lecteur permet.
    expect(result).not.toBeNull();
    expect(result!.busy).toBe(0);
    expect(result!.checkpointed).toBeLessThan(result!.log);
    expect(db.isOpen).toBe(false);
    // Le WAL est intact (jamais tronqué sous les pieds du lecteur) et le lecteur voit ensuite toutes les données.
    expect(existsSync(`${path}-wal`)).toBe(true);
    expect(statSync(`${path}-wal`).size).toBeGreaterThanOrEqual(walBefore);
    reader.exec('COMMIT');
    expect((reader.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n).toBe(3000);
    reader.close();
    // Dernière connexion fermée : SQLite a recopié le WAL dans la base et supprimé le fichier -wal.
    expect(existsSync(`${path}-wal`)).toBe(false);
    const check = new DatabaseSync(path, { readOnly: true });
    expect((check.prepare('SELECT COUNT(*) AS n FROM t').get() as { n: number }).n).toBe(3000);
    expect((check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok');
    check.close();
  });

  it('closeDb seule : tout est recopié, -wal supprimé ; appel répété sans effet', () => {
    const path = tmpDb();
    const db = openDb(path);
    db.exec('CREATE TABLE t (x); INSERT INTO t VALUES (1), (2);');
    const r = closeDb(db);
    expect(r).toMatchObject({ busy: 0 });
    expect(r!.checkpointed).toBe(r!.log);
    expect(existsSync(`${path}-wal`)).toBe(false);
    expect(closeDb(db)).toBeNull();
  });
});

describe('createShutdown', () => {
  it('arrête les tâches, ferme HTTP puis la base, sort avec 0 ; second signal ignoré', async () => {
    const path = tmpDb();
    const db = openDb(path);
    db.exec('CREATE TABLE t (x); INSERT INTO t VALUES (1);');
    const order: string[] = [];
    const exit = vi.fn((code: number) => order.push(`exit:${code}`));
    const shutdown = createShutdown({
      app: { close: async () => void order.push(`http(db ouverte=${db.isOpen})`) },
      db,
      stoppers: [() => order.push('tâche 1'), () => { throw new Error('refus'); }, () => order.push('tâche 3')],
      log: () => undefined,
      exit,
    });
    await Promise.all([shutdown('SIGTERM'), shutdown('SIGINT')]);
    expect(order).toEqual(['tâche 1', 'tâche 3', 'http(db ouverte=true)', 'exit:0']);
    expect(db.isOpen).toBe(false);
    expect(existsSync(`${path}-wal`)).toBe(false);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('requête bloquée : délai de garde → base fermée quand même, code 1', async () => {
    const db = openDb(tmpDb());
    const exit = vi.fn();
    const shutdown = createShutdown({
      app: { close: () => new Promise(() => undefined) },
      db,
      stoppers: [],
      log: () => undefined,
      exit,
      timeoutMs: 50,
    });
    void shutdown('SIGTERM');
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1), { timeout: 2000 });
    expect(db.isOpen).toBe(false);
  });
});

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

describe('processus réel : SIGTERM', () => {
  it(
    'le serveur démarre, répond, puis s’arrête proprement (code 0, base saine, WAL recopié)',
    async () => {
      const dataDir = mkdtempSync(join(tmpdir(), 'fw-sigterm-'));
      const port = await freePort();
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', 'src/index.ts'], {
        cwd: SERVER_DIR,
        env: {
          PATH: process.env.PATH,
          APP_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'),
          DATA_DIR: dataDir,
          PORT: String(port),
          TZ: 'Europe/Zurich',
          WEB_DIST_DIR: join(dataDir, 'pas-de-frontend'),
          // Aucun appel réseau réel : images d'exercices vers un port local fermé.
          EXERCISE_IMAGES_URL: 'http://127.0.0.1:9/',
          LOG_LEVEL: 'info',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      child.stdout.on('data', (d: Buffer) => (out += d.toString()));
      child.stderr.on('data', (d: Buffer) => (out += d.toString()));
      const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
      try {
        await vi.waitFor(
          async () => {
            const res = await fetch(`http://127.0.0.1:${port}/api/health`);
            expect(res.status).toBe(200);
          },
          { timeout: 45_000, interval: 250 },
        );
        const ready = await fetch(`http://127.0.0.1:${port}/api/health/ready`);
        expect(((await ready.json()) as { checks: { database: string } }).checks.database).toBe('ok');
        const t0 = Date.now();
        child.kill('SIGTERM');
        expect(await exited).toBe(0);
        expect(Date.now() - t0).toBeLessThan(10_000);
      } finally {
        if (child.exitCode === null) child.kill('SIGKILL');
      }
      expect(out).toContain('SIGTERM reçu');
      expect(out).toContain('arrêt terminé');
      const dbPath = join(dataDir, 'fitwebapp.db');
      expect(existsSync(`${dbPath}-wal`)).toBe(false);
      const check = new DatabaseSync(dbPath, { readOnly: true });
      expect((check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check).toBe('ok');
      expect((check.prepare('SELECT COUNT(*) AS n FROM schema_migrations').get() as { n: number }).n).toBeGreaterThan(10);
      check.close();
    },
    90_000,
  );
});
