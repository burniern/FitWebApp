import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { all, openDb, transaction, run, get } from '../src/db/index';
import { loadMigrations, migrate } from '../src/db/migrate';

describe('migrations', () => {
  it('appliquées une seule fois (idempotentes)', () => {
    const db = openDb(':memory:');
    const first = migrate(db);
    expect(first[0]).toBe('001_initial.sql');
    expect(migrate(db)).toEqual([]);
    const versions = all<{ version: number }>(db, 'SELECT version FROM schema_migrations');
    expect(versions.map((v) => v.version)).toEqual(loadMigrations().map((m) => m.version));
    db.close();
  });

  it('crée tout le schéma, FTS5 compris', () => {
    const db = openDb(':memory:');
    migrate(db);
    const tables = all<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type IN ('table') ORDER BY name").map(
      (t) => t.name,
    );
    for (const t of [
      'meta', 'auth_sessions', 'profile', 'weights', 'measurements', 'foods', 'foods_fts', 'diary_entries',
      'water_entries', 'meal_favorites', 'recipes', 'exercises', 'exercises_fts', 'programs', 'workout_templates',
      'workouts', 'workout_sets', 'push_subscriptions', 'reminders', 'scheduled_pushes', 'ai_usage',
    ]) {
      expect(tables).toContain(t);
    }
    db.close();
  });

  it('foods_fts synchronisé par triggers, insensible aux accents', () => {
    const db = openDb(':memory:');
    migrate(db);
    const now = '2026-12-01T00:00:00Z';
    const { lastInsertRowid } = run(
      db,
      "INSERT INTO foods (source, source_id, name, category, created_at, updated_at) VALUES ('swiss', 'g1', 'Crème brûlée', 'Desserts', ?, ?)",
      now,
      now,
    );
    const search = (q: string) =>
      all<{ id: number }>(db, 'SELECT rowid AS id FROM foods_fts WHERE foods_fts MATCH ?', q).map((r) => r.id);
    expect(search('creme brulee')).toEqual([lastInsertRowid]);
    run(db, "UPDATE foods SET name = 'Tarte aux pommes' WHERE id = ?", lastInsertRowid);
    expect(search('creme')).toEqual([]);
    expect(search('pomme*')).toEqual([lastInsertRowid]);
    run(db, 'DELETE FROM foods WHERE id = ?', lastInsertRowid);
    expect(search('pomme*')).toEqual([]);
    db.close();
  });

  it('une migration en échec est annulée entièrement', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-mig-'));
    writeFileSync(join(dir, '001_ok.sql'), 'CREATE TABLE a (x INTEGER);');
    writeFileSync(join(dir, '002_ko.sql'), 'CREATE TABLE b (x INTEGER); SELECT * FROM table_inexistante;');
    const db = openDb(':memory:');
    expect(() => migrate(db, loadMigrations(dir))).toThrow();
    expect(get(db, "SELECT name FROM sqlite_master WHERE name = 'b'")).toBeUndefined();
    expect(all(db, 'SELECT version FROM schema_migrations')).toHaveLength(1);
    db.close();
  });

  it('transactions imbriquées (savepoints)', () => {
    const db = openDb(':memory:');
    db.exec('CREATE TABLE t (x INTEGER)');
    transaction(db, () => {
      run(db, 'INSERT INTO t VALUES (1)');
      expect(() =>
        transaction(db, () => {
          run(db, 'INSERT INTO t VALUES (2)');
          throw new Error('annulé');
        }),
      ).toThrow('annulé');
    });
    expect(all<{ x: number }>(db, 'SELECT x FROM t').map((r) => r.x)).toEqual([1]);
    db.close();
  });
});
