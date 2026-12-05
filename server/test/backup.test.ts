import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { getMeta, openDb } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import {
  META_BACKUP_ERROR,
  META_BACKUP_OK,
  backupState,
  backupTick,
  runBackup,
  runManualBackup,
  verifyBackupFile,
  type BackupResult,
} from '../src/services/backup';

describe('sauvegarde nocturne', () => {
  it('crée une copie par jour et garde les plus récentes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-backup-'));
    const db = new DatabaseSync(join(dir, 'src.db'));
    db.exec('CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (42);');
    const out = join(dir, 'backups');
    const first = runBackup(db as never, out, new Date(2026, 11, 1, 3, 5), 2);
    expect(first).toMatch(/fitwebapp-2026-12-01\.db$/);
    expect(runBackup(db as never, out, new Date(2026, 11, 1, 4, 0), 2)).toBeNull();
    runBackup(db as never, out, new Date(2026, 11, 2, 3, 0), 2);
    runBackup(db as never, out, new Date(2026, 11, 3, 3, 0), 2);
    expect(readdirSync(out).sort()).toEqual(['fitwebapp-2026-12-02.db', 'fitwebapp-2026-12-03.db']);
    const copy = new DatabaseSync(join(out, 'fitwebapp-2026-12-03.db'));
    expect(copy.prepare('SELECT x FROM t').get()).toEqual({ x: 42 });
  });

  it('copie manuelle : nom distinct, vérifiée, jamais supprimée par la rotation', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-backup-'));
    const db = openDb(join(dir, 'fitwebapp.db'));
    migrate(db);
    const out = join(dir, 'backups');
    const manual = runManualBackup(db, out, new Date(2026, 11, 1, 14, 30, 5));
    expect(manual).toMatch(/manuel-fitwebapp-20261201-143005\.db$/);
    expect(() => runManualBackup(db, out, new Date(2026, 11, 1, 14, 30, 5))).toThrow(/existe déjà/);
    for (let d = 1; d <= 4; d++) runBackup(db, out, new Date(2026, 11, d, 3, 0), 2);
    expect(readdirSync(out).sort()).toEqual(['fitwebapp-2026-12-03.db', 'fitwebapp-2026-12-04.db', 'manuel-fitwebapp-20261201-143005.db']);
    expect(backupState(db, out)).toMatchObject({ count: 2, lastFile: { date: '2026-12-04' } });
    db.close();
  });

  it('une copie corrompue est refusée', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-backup-'));
    const bad = join(dir, 'bad.db');
    writeFileSync(bad, Buffer.alloc(8192, 0x41));
    expect(() => verifyBackupFile(bad)).toThrow();
  });

  it('backupTick : avant 03:00 rien ; succès puis échec enregistrés (meta) et signalés', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-backup-'));
    const db = openDb(join(dir, 'fitwebapp.db'));
    migrate(db);
    const results: BackupResult[] = [];
    const logs: string[] = [];
    const opts = (now: Date) => ({ now: () => now, log: (m: string) => logs.push(m), onResult: (r: BackupResult) => results.push(r) });
    expect(backupTick(db, join(dir, 'backups'), opts(new Date(2026, 11, 1, 2, 59)))).toBeNull();
    const ok = backupTick(db, join(dir, 'backups'), opts(new Date(2026, 11, 1, 3, 10)));
    expect(ok).toMatchObject({ ok: true });
    expect(getMeta(db, META_BACKUP_OK)).toBe(new Date(2026, 11, 1, 3, 10).toISOString());
    // Déjà faite aujourd'hui : aucune nouvelle tentative signalée.
    expect(backupTick(db, join(dir, 'backups'), opts(new Date(2026, 11, 1, 3, 20)))).toBeNull();
    // Dossier impossible à créer (un fichier porte ce nom) : échec enregistré.
    const blocker = join(dir, 'pas-un-dossier');
    writeFileSync(blocker, 'x');
    const failed = backupTick(db, blocker, opts(new Date(2026, 11, 2, 3, 0)));
    expect(failed).toMatchObject({ ok: false });
    expect(getMeta(db, META_BACKUP_ERROR)).toBe(new Date(2026, 11, 2, 3, 0).toISOString());
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    expect(logs).toEqual(['Sauvegarde créée', 'Échec de la sauvegarde']);
    expect(existsSync(join(dir, 'backups', 'fitwebapp-2026-12-01.db.partiel'))).toBe(false);
    db.close();
  });
});
