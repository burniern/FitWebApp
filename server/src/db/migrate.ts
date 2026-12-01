import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MIGRATIONS_DIR } from '../paths';
import { all, run, transaction, type Db } from './index';

const FILE_RE = /^(\d{3})_[\w-]+\.sql$/;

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
    transaction(db, () => {
      db.exec(m.sql);
      run(db, 'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', m.version, m.name, new Date().toISOString());
    });
    applied.push(m.name);
  }
  return applied;
}
