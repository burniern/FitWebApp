import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { runBackup } from '../src/services/backup';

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
});
