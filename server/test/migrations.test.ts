import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { all, openDb, transaction, run, get } from '../src/db/index';
import { loadMigrations, migrate } from '../src/db/migrate';

const NOW = '2026-11-20T10:00:00.000Z';

/** Base à l'ancien schéma mono-utilisateur (001–005) remplie avec des données de chaque type. */
function legacyDb() {
  const db = openDb(':memory:');
  migrate(db, loadMigrations().filter((m) => m.version <= 5));
  const ins = (sql: string, ...p: Array<string | number | null>) => run(db, sql, ...p);
  ins("INSERT INTO meta (key, value) VALUES ('reminders_defaults_seeded', '1')");
  ins("INSERT INTO auth_sessions (id, created_at, expires_at, last_seen_at) VALUES ('h', ?, '2027-06-01', ?)", NOW, NOW);
  ins(
    `INSERT INTO profile (id, sex, birth_date, height_cm, weight_kg, activity_level, goal, weekly_rate_kg, targets_mode, onboarded, updated_at)
     VALUES (1, 'female', '1990-05-05', 168, 62, 'light', 'maintain', 0, 'auto', 1, ?)`,
    NOW,
  );
  ins("INSERT INTO weights (date, weight_kg, note) VALUES ('2026-11-01', 62.5, 'matin'), ('2026-11-15', 62, NULL)");
  ins("INSERT INTO measurements (date, waist_cm) VALUES ('2026-11-01', 70)");
  const food = (source: string, sourceId: string | null, name: string, extra = '') =>
    ins(
      `INSERT INTO foods (source, source_id, barcode, name, kcal, protein_g, carbs_g, fat_g, micros, created_at, updated_at${extra ? `, ${extra}` : ''})
       VALUES (?, ?, NULL, ?, 100, 1, 2, 3, '{}', ?, ?${extra ? ', 1' : ''})`,
      source,
      sourceId,
      name,
      NOW,
      NOW,
    ).lastInsertRowid;
  const swiss = food('swiss', 'g1', 'Pomme crue');
  const off = food('off', '3017620422003', 'Nutella');
  const offEdited = food('off', '7610000000001', 'Yogourt corrigé', 'user_modified');
  const custom = food('custom', null, 'Barre maison');
  const recipeFood = food('recipe', '1', 'Soupe');
  ins('UPDATE foods SET favorite = 1, use_count = 4, last_used_at = ? WHERE id = ?', NOW, swiss);
  ins('UPDATE foods SET use_count = 2, last_used_at = ? WHERE id = ?', NOW, custom);
  ins(
    `INSERT INTO diary_entries (date, meal, food_id, name, quantity_g, kcal, per100, origin, created_at)
     VALUES ('2026-11-20', 'lunch', ?, 'Pomme crue', 150, 150, '{}', 'search', ?)`,
    swiss,
    NOW,
  );
  ins("INSERT INTO water_entries (date, ml, created_at) VALUES ('2026-11-20', 250, ?)", NOW);
  ins("INSERT INTO meal_favorites (name, meal, items, created_at) VALUES ('Petit-déj', 'breakfast', '[]', ?)", NOW);
  ins("INSERT INTO recipes (id, name, servings, items, food_id, created_at, updated_at) VALUES (1, 'Soupe', 2, '[]', ?, ?, ?)", recipeFood, NOW, NOW);
  ins(
    `INSERT INTO exercises (id, name_en, custom, sort_name) VALUES ('Barbell_Squat', 'Barbell Squat', 0, 'squat'),
       ('custom-abc', 'Mon exo', 1, 'mon exo')`,
  );
  ins(
    `INSERT INTO programs (name, source, builtin_key, days_per_week, days, active, next_day_index, created_at, updated_at)
     VALUES ('Tout fait', 'builtin', 'fb-3', 3, '[]', 1, 2, ?, ?), ('Le mien', 'custom', NULL, 2, '[]', 0, 0, ?, ?)`,
    NOW,
    NOW,
    NOW,
    NOW,
  );
  ins("INSERT INTO workout_templates (name, exercises, created_at, updated_at) VALUES ('Jambes', '[]', ?, ?)", NOW, NOW);
  ins(
    `INSERT INTO workouts (id, name, status, started_at, updated_at, program_id, new_records, program_advanced)
     VALUES ('11111111-1111-4111-8111-111111111111', 'Séance', 'done', ?, ?, 1, 2, 1)`,
    NOW,
    NOW,
  );
  ins(
    `INSERT INTO workout_sets (id, workout_id, exercise_id, exercise_order, set_index, reps, weight_kg, done)
     VALUES ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Barbell_Squat', 0, 0, 5, 100, 1)`,
  );
  ins("INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at) VALUES ('https://web.push.apple.com/x', 'k', 'a', ?)", NOW);
  ins("INSERT INTO reminders (kind, label, time) VALUES ('water', 'Eau', '10:00')");
  ins("INSERT INTO scheduled_pushes (kind, fire_at, payload) VALUES ('rest_timer', ?, '{}')", NOW);
  ins("INSERT INTO ai_usage (kind, model, input_tokens, output_tokens, created_at) VALUES ('photo', 'm', 10, 20, ?)", NOW);
  return { db, ids: { swiss, off, offEdited, custom, recipeFood } };
}

describe('migration 006 (multi-utilisateur) sur une base existante', () => {
  it('rattache toutes les données à l’utilisateur n° 1, catalogue partagé, intégrité des clés étrangères', () => {
    const { db, ids } = legacyDb();
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual(['006_multi_user.sql', '007_auth.sql', '008_batch_cooking.sql', '009_public_launch.sql', '010_coach.sql', '011_preferences.sql', '012_custom_meals.sql']);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(all(db, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);

    expect(all(db, 'SELECT id, username, role, status FROM users')).toEqual([
      { id: 1, username: 'admin', role: 'superadmin', status: 'pending' }, // phase 10 : premier admin → super admin
    ]);
    // Anciennes sessions purgées (non rattachables).
    expect(all(db, 'SELECT * FROM auth_sessions')).toEqual([]);

    for (const t of [
      'weights', 'measurements', 'diary_entries', 'water_entries', 'meal_favorites', 'recipes', 'workout_templates',
      'workouts', 'workout_sets', 'push_subscriptions', 'reminders', 'scheduled_pushes', 'ai_usage',
    ]) {
      const rows = all<{ user_id: number }>(db, `SELECT user_id FROM ${t}`);
      expect(rows.length, t).toBeGreaterThan(0);
      expect(rows.every((r) => r.user_id === 1), t).toBe(true);
    }
    expect(get(db, 'SELECT user_id, sex, height_cm, onboarded FROM profile')).toEqual({
      user_id: 1,
      sex: 'female',
      height_cm: 168,
      onboarded: 1,
    });
    expect(all(db, 'SELECT date, weight_kg, note FROM weights ORDER BY date')).toEqual([
      { date: '2026-11-01', weight_kg: 62.5, note: 'matin' },
      { date: '2026-11-15', weight_kg: 62, note: null },
    ]);

    // Aliments : catalogue partagé (user_id NULL), personnels à l'utilisateur 1 ; OFF corrigé → copie personnelle.
    const foods = all<{ id: number; user_id: number | null; source: string; source_id: string | null }>(
      db,
      'SELECT id, user_id, source, source_id FROM foods ORDER BY id',
    );
    expect(foods).toEqual([
      { id: ids.swiss, user_id: null, source: 'swiss', source_id: 'g1' },
      { id: ids.off, user_id: null, source: 'off', source_id: '3017620422003' },
      { id: ids.offEdited, user_id: 1, source: 'custom', source_id: null },
      { id: ids.custom, user_id: 1, source: 'custom', source_id: null },
      { id: ids.recipeFood, user_id: 1, source: 'recipe', source_id: '1' },
    ]);
    expect(all(db, 'SELECT user_id, food_id, favorite, use_count, last_used_at FROM user_food_stats ORDER BY food_id')).toEqual([
      { user_id: 1, food_id: ids.swiss, favorite: 1, use_count: 4, last_used_at: NOW },
      { user_id: 1, food_id: ids.custom, favorite: 0, use_count: 2, last_used_at: NOW },
    ]);
    const cols = all<{ name: string }>(db, 'PRAGMA table_info(foods)').map((c) => c.name);
    for (const c of ['favorite', 'use_count', 'last_used_at', 'user_modified']) expect(cols).not.toContain(c);
    // Index plein texte reconstruit et triggers recréés.
    const fts = (q: string) => all<{ id: number }>(db, 'SELECT rowid AS id FROM foods_fts WHERE foods_fts MATCH ?', q).map((r) => r.id);
    expect(fts('pomme')).toEqual([ids.swiss]);
    run(db, 'UPDATE foods SET name = ? WHERE id = ?', 'Poire crue', ids.swiss);
    expect(fts('poire')).toEqual([ids.swiss]);
    expect(fts('pomme')).toEqual([]);
    expect(get(db, 'SELECT food_id FROM diary_entries')).toEqual({ food_id: ids.swiss });
    expect(get(db, 'SELECT food_id FROM recipes')).toEqual({ food_id: ids.recipeFood });

    // Exercices et programmes : catalogue partagé, personnels à l'utilisateur 1 ; état de programme migré.
    expect(all(db, 'SELECT id, user_id FROM exercises ORDER BY id')).toEqual([
      { id: 'Barbell_Squat', user_id: null },
      { id: 'custom-abc', user_id: 1 },
    ]);
    expect(all(db, 'SELECT id, user_id, source FROM programs ORDER BY id')).toEqual([
      { id: 1, user_id: null, source: 'builtin' },
      { id: 2, user_id: 1, source: 'custom' },
    ]);
    expect(all(db, 'SELECT user_id, program_id, active, next_day_index FROM user_program_state')).toEqual([
      { user_id: 1, program_id: 1, active: 1, next_day_index: 2 },
    ]);
    expect(get(db, 'SELECT new_records, program_advanced FROM workouts')).toEqual({ new_records: 2, program_advanced: 1 });

    // Drapeau des rappels par défaut : désormais par utilisateur.
    expect(all(db, "SELECT key FROM meta WHERE key LIKE 'reminders_defaults_seeded%'")).toEqual([
      { key: 'reminders_defaults_seeded:1' },
    ]);
    db.close();
  });

  it('contraintes : user_id obligatoire, cohérence catalogue / propriétaire, suppression en cascade', () => {
    const { db } = legacyDb();
    migrate(db);
    expect(() => run(db, "INSERT INTO weights (date, weight_kg) VALUES ('2026-12-01', 70)")).toThrow(/NOT NULL/);
    expect(() =>
      run(db, "INSERT INTO foods (source, name, created_at, updated_at) VALUES ('custom', 'x', 'a', 'a')"),
    ).toThrow(/CHECK/);
    expect(() =>
      run(db, "INSERT INTO foods (user_id, source, source_id, name, created_at, updated_at) VALUES (1, 'swiss', 'z', 'x', 'a', 'a')"),
    ).toThrow(/CHECK/);
    expect(() => run(db, "INSERT INTO exercises (id, name_en, custom) VALUES ('custom-z', 'z', 1)")).toThrow(/CHECK/);
    expect(() =>
      run(db, "INSERT INTO programs (name, source, days_per_week, created_at, updated_at) VALUES ('p', 'custom', 2, 'a', 'a')"),
    ).toThrow(/CHECK/);
    // Une série ne peut pas appartenir à un autre utilisateur que sa séance.
    run(db, "INSERT INTO users (id, username, display_name, created_at, updated_at) VALUES (2, 'bob', 'Bob', 'a', 'a')");
    expect(() =>
      run(
        db,
        `INSERT INTO workout_sets (id, workout_id, user_id, exercise_id, exercise_order, set_index)
         VALUES ('x', '11111111-1111-4111-8111-111111111111', 2, 'Barbell_Squat', 0, 1)`,
      ),
    ).toThrow(/FOREIGN KEY/);
    // Un seul programme actif par utilisateur.
    expect(() =>
      run(db, "INSERT INTO user_program_state (user_id, program_id, active, updated_at) VALUES (1, 2, 1, 'a')"),
    ).toThrow(/UNIQUE/);

    run(db, 'DELETE FROM users WHERE id = 1');
    for (const t of ['profile', 'weights', 'diary_entries', 'workouts', 'workout_sets', 'reminders', 'user_food_stats', 'user_program_state']) {
      expect(get<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${t}`)!.n, t).toBe(0);
    }
    // Phase 10 : le journal IA est conservé (budget mensuel global), détaché du compte supprimé.
    expect(all(db, 'SELECT user_id FROM ai_usage')).toEqual([{ user_id: null }]);
    // Le catalogue partagé reste.
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM foods WHERE user_id IS NULL')!.n).toBe(2);
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM programs')!.n).toBe(1);
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
    db.close();
  });

  it('migration avec clés étrangères désactivées : violation détectée → annulée, clés réactivées', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fw-mig-fk-'));
    writeFileSync(join(dir, '001_a.sql'), 'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (p_id INTEGER REFERENCES p(id));');
    writeFileSync(join(dir, '002_b.sql'), '-- migrate: foreign_keys=off\nINSERT INTO c (p_id) VALUES (42);');
    const db = openDb(':memory:');
    expect(() => migrate(db, loadMigrations(dir))).toThrow(/clés étrangères invalides/);
    expect(all(db, 'SELECT * FROM c')).toEqual([]);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    db.close();
  });
});

describe('migrations', () => {
  it('appliquées une seule fois (idempotentes)', () => {
    const db = openDb(':memory:');
    const first = migrate(db);
    expect(first[0]).toBe('001_initial.sql');
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual([]);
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
      'users', 'user_food_stats', 'user_program_state',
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

describe('migration 009 (lancement public)', () => {
  it('rôle superadmin pour le premier admin actif, nouvelles colonnes et tables, journal IA conservé, cache d’images supprimé', () => {
    const db = openDb(':memory:');
    const all8 = loadMigrations();
    migrate(db, all8.filter((m) => m.version <= 8));
    run(db, "UPDATE users SET username = 'ancien', status = 'disabled' WHERE id = 1");
    run(db, "INSERT INTO users (id, username, display_name, role, status, password_hash, created_at, updated_at) VALUES (2, 'chef', 'Chef', 'admin', 'active', 'h', 'x', 'x'), (3, 'bob', 'Bob', 'user', 'pending', 'h', 'x', 'x'), (4, 'adj', 'Adj', 'admin', 'active', NULL, 'x', 'x')");
    run(db, "INSERT INTO ai_usage (user_id, kind, model, input_tokens, output_tokens, created_at) VALUES (3, 'photo', 'm', 1, 2, 'x')");
    run(db, "INSERT INTO auth_sessions (id, public_id, user_id, created_at, last_seen_at, expires_at, idle_expires_at, auth_method, restricted) VALUES ('s', 'p', 3, 'x', 'x', 'z', 'z', 'password_totp', 1)");
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual(['009_public_launch.sql', '010_coach.sql', '011_preferences.sql', '012_custom_meals.sql']);
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    expect(all(db, 'SELECT id, role, status FROM users ORDER BY id')).toEqual([
      { id: 1, role: 'admin', status: 'disabled' },
      { id: 2, role: 'superadmin', status: 'active' },
      { id: 3, role: 'user', status: 'active' }, // 2FA facultative : compte avec mot de passe activé
      { id: 4, role: 'admin', status: 'active' },
    ]);
    expect(get(db, 'SELECT restricted FROM auth_sessions')).toEqual({ restricted: 0 });
    const cols = all<{ name: string }>(db, 'PRAGMA table_info(users)').map((c) => c.name);
    for (const c of ['email', 'email_canonical', 'email_verified_at', 'birth_year', 'locale', 'consent_version', 'consent_at', 'health_consent_at', 'supporter_until']) {
      expect(cols).toContain(c);
    }
    for (const t of ['email_tokens', 'invite_codes', 'platform_settings', 'signup_attempts', 'email_log']) {
      expect(get(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", t), t).toBeDefined();
    }
    expect(get(db, "SELECT name FROM sqlite_master WHERE name = 'recipe_image_cache'")).toBeUndefined();
    // Unicité de l'adresse (forme canonique) ; journal IA conservé après suppression du compte.
    run(db, "UPDATE users SET email_canonical = 'a@b.ch' WHERE id = 3");
    expect(() => run(db, "UPDATE users SET email_canonical = 'a@b.ch' WHERE id = 4")).toThrow(/UNIQUE/);
    expect(() => run(db, "UPDATE users SET role = 'root' WHERE id = 4")).toThrow(/CHECK/);
    run(db, 'DELETE FROM users WHERE id = 3');
    expect(all(db, 'SELECT user_id, kind FROM ai_usage')).toEqual([{ user_id: null, kind: 'photo' }]);
  });
});

describe('migration 011 (préférences)', () => {
  it('préférences par défaut pour les comptes existants, rappels de repas associés, suppression en cascade', () => {
    const db = openDb(':memory:');
    const all10 = loadMigrations();
    migrate(db, all10.filter((m) => m.version <= 10));
    run(db, "INSERT INTO users (id, username, display_name, role, status, password_hash, created_at, updated_at, locale) VALUES (2, 'bob', 'Bob', 'user', 'active', 'h', 'x', 'x', 'de-CH')");
    run(db, "INSERT INTO reminders (user_id, kind, label, time) VALUES (2, 'meal', 'Petit-déjeuner', '08:00'), (2, 'meal', 'Dîner', '12:30'), (2, 'meal', 'Souper', '19:30'), (2, 'meal', 'Goûter', '16:00'), (2, 'water', 'Dîner', '12:00')");
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual(['011_preferences.sql', '012_custom_meals.sql']);
    const rows = all<Record<string, unknown>>(db, 'SELECT * FROM user_preferences ORDER BY user_id');
    expect(rows.map((r) => r.user_id)).toEqual([1, 2]);
    expect(rows[1]).toMatchObject({
      locale: 'fr',
      region: 'CH',
      timezone: 'Europe/Zurich',
      unit_system: 'metric',
      energy_unit: 'kcal',
      theme: 'auto',
      comfort: 0,
      donation_prompts: 1,
    });
    const meals = JSON.parse(String(rows[1]!.meals)) as Array<{ key: string; share: number; label: null; enabled: boolean }>;
    expect(meals.map((m) => [m.key, m.share, m.label, m.enabled])).toEqual([
      ['breakfast', 0.25, null, true],
      ['lunch', 0.35, null, true],
      ['dinner', 0.3, null, true],
      ['snack', 0.1, null, true],
    ]);
    expect(all(db, 'SELECT label, meal_key FROM reminders ORDER BY id')).toEqual([
      { label: 'Petit-déjeuner', meal_key: 'breakfast' },
      { label: 'Dîner', meal_key: 'lunch' },
      { label: 'Souper', meal_key: 'dinner' },
      { label: 'Goûter', meal_key: null },
      { label: 'Dîner', meal_key: null },
    ]);
    expect(() => run(db, "UPDATE user_preferences SET locale = 'es' WHERE user_id = 2")).toThrow(/CHECK/);
    run(db, 'DELETE FROM users WHERE id = 2');
    expect(all(db, 'SELECT user_id FROM user_preferences')).toEqual([{ user_id: 1 }]);
  });
});

describe('migration 012 (prises supplémentaires dans le journal)', () => {
  it('conserve les entrées et favoris, accepte custom_<n>, refuse les autres clés', () => {
    const db = openDb(':memory:');
    migrate(db, loadMigrations().filter((m) => m.version <= 11));
    run(db, "INSERT INTO users (id, username, display_name, role, status, password_hash, created_at, updated_at) VALUES (2, 'bob', 'Bob', 'user', 'active', 'h', 'x', 'x')");
    run(db, "INSERT INTO diary_entries (id, user_id, date, meal, name, quantity_g, kcal, per100, origin, created_at) VALUES (7, 2, '2026-12-01', 'lunch', 'Riz', 100, 130, '{}', 'manual', 'x')");
    run(db, "INSERT INTO meal_favorites (id, user_id, name, meal, items, created_at) VALUES (3, 2, 'Midi', 'lunch', '[]', 'x')");
    expect(() =>
      run(db, "INSERT INTO diary_entries (user_id, date, meal, name, quantity_g, per100, origin, created_at) VALUES (2, '2026-12-01', 'custom_1', 'X', 1, '{}', 'manual', 'x')"),
    ).toThrow(/CHECK/);
    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual(['012_custom_meals.sql']);
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    expect(get(db, 'SELECT id, user_id, meal, kcal FROM diary_entries')).toEqual({ id: 7, user_id: 2, meal: 'lunch', kcal: 130 });
    expect(get(db, 'SELECT id, meal FROM meal_favorites')).toEqual({ id: 3, meal: 'lunch' });
    run(db, "INSERT INTO diary_entries (user_id, date, meal, name, quantity_g, per100, origin, created_at) VALUES (2, '2026-12-01', 'custom_12', 'X', 1, '{}', 'manual', 'x')");
    run(db, "UPDATE meal_favorites SET meal = 'custom_2' WHERE id = 3");
    for (const bad of ['brunch', 'custom_', 'custom_0', 'custom_1a', 'custom_12345']) {
      expect(() => run(db, 'UPDATE diary_entries SET meal = ? WHERE id = 7', bad), bad).toThrow(/CHECK/);
    }
    expect(
      all(db, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name IN ('diary_entries', 'meal_favorites') ORDER BY name"),
    ).toEqual([{ name: 'idx_diary_entries_food' }, { name: 'idx_diary_entries_user_date' }, { name: 'idx_meal_favorites_user' }]);
    run(db, 'DELETE FROM users WHERE id = 2');
    expect(all(db, 'SELECT id FROM diary_entries')).toEqual([]);
  });
});

describe('migration 012 sur une base peuplée (plusieurs comptes, aliments, batch cooking)', () => {
  it('lignes identiques, clés étrangères entrantes et sortantes intactes, schéma des autres tables inchangé', () => {
    const db = openDb(':memory:');
    migrate(db, loadMigrations().filter((m) => m.version <= 11));
    run(db, "INSERT INTO users (id, username, display_name, role, status, password_hash, created_at, updated_at) VALUES (2, 'bob', 'Bob', 'user', 'active', 'h', 'x', 'x'), (3, 'eve', 'Eve', 'user', 'active', 'h', 'x', 'x')");
    run(db, "INSERT INTO foods (id, user_id, source, name, kcal, created_at, updated_at) VALUES (900, 2, 'custom', 'Pain', 250, 'x', 'x')");
    const meals = ['breakfast', 'lunch', 'dinner', 'snack'];
    for (let i = 1; i <= 40; i++) {
      run(
        db,
        "INSERT INTO diary_entries (id, user_id, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at) VALUES (?, ?, '2026-12-01', ?, ?, ?, ?, ?, 1.5, 2.5, 3.5, NULL, 0.5, NULL, 0.01, '{\"vit_c_mg\":3}', '{\"kcal\":250}', 'manual', ?)",
        i * 3,
        i % 2 === 0 ? 2 : 3,
        meals[i % 4]!,
        i % 5 === 0 ? 900 : null,
        `Aliment ${i}`,
        i * 10,
        i * 25,
        `2026-12-01T08:${String(i).padStart(2, '0')}:00Z`,
      );
    }
    run(db, "INSERT INTO meal_favorites (id, user_id, name, meal, items, created_at) VALUES (5, 2, 'Midi', 'lunch', '[{\"x\":1}]', 'x'), (6, 3, 'Libre', NULL, '[]', 'x')");
    run(db, "INSERT INTO batch_plans (id, user_id, status, request, seed, created_at, updated_at) VALUES (1, 2, 'done', '{}', 1, 'x', 'x')");
    run(db, "INSERT INTO batch_library (id, user_id, origin, title, source_url, source_site, per100, created_at, updated_at) VALUES (1, 2, 'import', 'Curry', 'https://e.x/c', 'e.x', '{}', 'x', 'x')");
    run(db, "INSERT INTO batch_slots (id, user_id, plan_id, date, meal, batch_recipe_id, portion_g, nutrition, status, logged_entry_id) VALUES (1, 2, 1, '2026-12-01', 'lunch', 1, 350, '{}', 'logged', 6), (2, 2, 1, '2026-12-02', 'dinner', 1, 350, '{}', 'logged', 12)");
    const before = {
      entries: all(db, 'SELECT * FROM diary_entries ORDER BY id'),
      favorites: all(db, 'SELECT * FROM meal_favorites ORDER BY id'),
      slots: all(db, 'SELECT * FROM batch_slots ORDER BY id'),
      otherSchema: all(db, "SELECT name, sql FROM sqlite_master WHERE tbl_name NOT IN ('diary_entries', 'meal_favorites', 'schema_migrations') ORDER BY name"),
    };

    expect(migrate(db, loadMigrations().filter((m) => m.version <= 12))).toEqual(['012_custom_meals.sql']);
    expect(all(db, 'SELECT * FROM diary_entries ORDER BY id')).toEqual(before.entries);
    expect(all(db, 'SELECT * FROM meal_favorites ORDER BY id')).toEqual(before.favorites);
    expect(all(db, 'SELECT * FROM batch_slots ORDER BY id')).toEqual(before.slots);
    expect(all(db, "SELECT name, sql FROM sqlite_master WHERE tbl_name NOT IN ('diary_entries', 'meal_favorites', 'schema_migrations') ORDER BY name")).toEqual(before.otherSchema);
    expect(all(db, 'PRAGMA foreign_key_check')).toEqual([]);
    expect(all(db, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    expect(get<{ foreign_keys: number }>(db, 'PRAGMA foreign_keys')?.foreign_keys).toBe(1);
    // batch_slots → diary_entries : ON DELETE SET NULL toujours actif sur la table recréée.
    run(db, 'DELETE FROM diary_entries WHERE id = 6');
    expect(get(db, 'SELECT logged_entry_id FROM batch_slots WHERE id = 1')).toEqual({ logged_entry_id: null });
    // diary_entries → foods : ON DELETE SET NULL ; → users : ON DELETE CASCADE.
    run(db, 'DELETE FROM foods WHERE id = 900');
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM diary_entries WHERE food_id IS NOT NULL')?.n).toBe(0);
    run(db, 'DELETE FROM users WHERE id = 3');
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM diary_entries WHERE user_id = 3')?.n).toBe(0);
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM meal_favorites WHERE user_id = 3')?.n).toBe(0);
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM diary_entries WHERE user_id = 2')?.n).toBe(19);
    // Le plan de requête utilise toujours l'index (user_id, date, meal).
    const plan = all<{ detail: string }>(db, "EXPLAIN QUERY PLAN SELECT * FROM diary_entries WHERE user_id = 2 AND date = '2026-12-01'");
    expect(plan.map((p) => p.detail).join(' ')).toMatch(/idx_diary_entries_user_date/);
  });
});
