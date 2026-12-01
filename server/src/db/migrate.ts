import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../paths';
import { all, get, run, transaction, type Db } from './index';

const FILE_RE = /^(\d{3})_[\w-]+\.sql$/;
/**
 * Directive (commentaire SQL) : désactive les clés étrangères pendant la migration, pour recréer des tables
 * référencées (procédure de modification de schéma de SQLite). `PRAGMA foreign_keys` est sans effet dans une
 * transaction : il est donc changé avant BEGIN, puis `PRAGMA foreign_key_check` est exigé vide avant COMMIT.
 */
const FK_OFF_RE = /^--\s*migrate:\s*foreign_keys\s*=\s*off\s*$/im;

export interface MigrationFile {
  version: number;
  name: string;
  sql: string;
}

/** Liste les fichiers NNN_nom.sql, triés par numéro. */
export function loadMigrations(dir: string = MIGRATIONS_DIR): MigrationFile[] {
  const files = readdirSync(dir).filter((f) => FILE_RE.test(f));
  const migrations = files.map((name) => ({
    version: Number(FILE_RE.exec(name)![1]),
    name,
    sql: readFileSync(join(dir, name), 'utf8'),
  }));
  migrations.sort((a, b) => a.version - b.version);
  for (let i = 1; i < migrations.length; i++) {
    if (migrations[i]!.version === migrations[i - 1]!.version) {
      throw new Error(`Migrations en double pour le numéro ${migrations[i]!.version}`);
    }
  }
  return migrations;
}

/**
 * Applique les migrations manquantes, chacune dans sa transaction.
 * Idempotent : renvoie la liste des fichiers appliqués lors de cet appel.
 */
export function migrate(db: Db, migrations: MigrationFile[] = loadMigrations()): string[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const done = new Set(all<{ version: number }>(db, 'SELECT version FROM schema_migrations').map((r) => r.version));
  const applied: string[] = [];
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    const fkOff = FK_OFF_RE.test(m.sql);
    const fkWasOn = get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys === 1;
    if (fkOff && fkWasOn) db.exec('PRAGMA foreign_keys = OFF');
    try {
      transaction(db, () => {
        db.exec(m.sql);
        if (fkOff) {
          const violations = all<{ table: string; parent: string }>(db, 'PRAGMA foreign_key_check');
          if (violations.length) {
            const tables = [...new Set(violations.map((v) => `${v.table} → ${v.parent}`))].join(', ');
            throw new Error(`Migration ${m.name} : clés étrangères invalides (${tables}).`);
          }
        }
        run(db, 'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', m.version, m.name, new Date().toISOString());
      });
    } finally {
      if (fkOff && fkWasOn) db.exec('PRAGMA foreign_keys = ON');
    }
    applied.push(m.name);
  }
  return applied;
}
