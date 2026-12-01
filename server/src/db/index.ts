import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type Db = DatabaseSync;
/** Paramètres positionnels, ou un unique objet de paramètres nommés (`:nom`, `@nom`, `$nom`). */
export type SqlParams = SQLInputValue[] | [Record<string, SQLInputValue>];

/** Ouvre la base SQLite et applique les pragmas. `':memory:'` pour les tests. */
export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');
  return db;
}

/** Toutes les lignes, typées par l'appelant (aucune vérification à l'exécution). */
export function all<T>(db: Db, sql: string, ...params: SqlParams): T[] {
  return db.prepare(sql).all(...(params as SQLInputValue[])) as T[];
}

/** Première ligne ou undefined. */
export function get<T>(db: Db, sql: string, ...params: SqlParams): T | undefined {
  return db.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
}

/** Exécute une requête d'écriture. */
export function run(db: Db, sql: string, ...params: SqlParams): { changes: number; lastInsertRowid: number } {
  const r = db.prepare(sql).run(...(params as SQLInputValue[]));
  return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
}

const depth = new WeakMap<Db, number>();

/**
 * Exécute `fn` dans une transaction (BEGIN IMMEDIATE … COMMIT, ROLLBACK si exception).
 * Les appels imbriqués utilisent des SAVEPOINT. `fn` doit être synchrone.
 */
export function transaction<T>(db: Db, fn: () => T): T {
  const level = depth.get(db) ?? 0;
  const sp = `sp_${level}`;
  db.exec(level === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${sp}`);
  depth.set(db, level + 1);
  try {
    const result = fn();
    db.exec(level === 0 ? 'COMMIT' : `RELEASE ${sp}`);
    return result;
  } catch (err) {
    db.exec(level === 0 ? 'ROLLBACK' : `ROLLBACK TO ${sp}; RELEASE ${sp}`);
    throw err;
  } finally {
    depth.set(db, level);
  }
}

/** Lit une valeur de la table meta. */
export function getMeta(db: Db, key: string): string | undefined {
  return get<{ value: string }>(db, 'SELECT value FROM meta WHERE key = ?', key)?.value;
}

/** Écrit (upsert) une valeur dans la table meta. */
export function setMeta(db: Db, key: string, value: string): void {
  run(db, 'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}
