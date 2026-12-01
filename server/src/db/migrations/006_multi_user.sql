-- migrate: foreign_keys=off
-- 006 — comptes multi-utilisateurs : isolation des données par utilisateur (docs/SECURITE.md §2 et §4).
--
-- La directive ci-dessus demande au système de migration de désactiver les clés étrangères le temps de la
-- migration (impossible dans une transaction) : les tables sont recréées (procédure « 12 étapes » de SQLite),
-- puis `PRAGMA foreign_key_check` est vérifié avant la validation de la transaction.
--
-- L'utilisateur n° 1 (admin, `pending`) reçoit toutes les données existantes de l'installation mono-utilisateur ;
-- l'invitation d'amorçage le « réclamera ». Catalogue partagé (user_id NULL) : aliments swiss/off, exercices non
-- personnalisés, programmes tout faits. Préférences par utilisateur sur le catalogue : user_food_stats,
-- user_program_state.

-- ───────────── Utilisateurs ─────────────

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  password_hash TEXT,                  -- scrypt$N$r$p$sel$hash, NULL si passkeys seules
  totp_secret_enc TEXT,                -- AES-256-GCM (APP_ENCRYPTION_KEY), NULL si pas de TOTP
  totp_last_step INTEGER,              -- anti-rejeu TOTP
  access_email TEXT,                   -- liaison Cloudflare Access (facultatif)
  ai_daily_limit INTEGER CHECK (ai_daily_limit IS NULL OR ai_daily_limit >= 0), -- NULL = AI_DAILY_LIMIT
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

INSERT INTO users (id, username, display_name, role, status, created_at, updated_at)
VALUES (1, 'admin', 'Administrateur', 'admin', 'pending',
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- ───────────── Sessions (purgées : non rattachables à un utilisateur) ─────────────

DROP TABLE auth_sessions;
CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,                 -- sha256 (hex) du jeton du cookie
  public_id TEXT NOT NULL UNIQUE,      -- identifiant non secret (affichage, révocation)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,            -- expiration absolue
  idle_expires_at TEXT NOT NULL,       -- expiration d'inactivité
  ip TEXT,
  user_agent TEXT,
  auth_method TEXT NOT NULL,           -- AuthMethod (shared/types.ts), validé par le code
  reauth_at TEXT,                      -- dernière réauthentification (mode sensible)
  restricted INTEGER NOT NULL DEFAULT 0 -- 1 : seule la configuration de la 2FA est permise
);
CREATE INDEX idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);

-- ───────────── Profil & corps ─────────────

CREATE TABLE profile_new (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sex TEXT CHECK (sex IN ('male', 'female')),
  birth_date TEXT,
  height_cm REAL,
  weight_kg REAL,
  activity_level TEXT CHECK (activity_level IN ('sedentary', 'light', 'moderate', 'active', 'very_active')),
  goal TEXT CHECK (goal IN ('lose', 'maintain', 'gain')),
  weekly_rate_kg REAL,
  targets_mode TEXT NOT NULL DEFAULT 'auto' CHECK (targets_mode IN ('auto', 'manual')),
  kcal_target REAL,
  protein_g REAL,
  carbs_g REAL,
  fat_g REAL,
  fiber_g REAL,
  water_ml REAL,
  onboarded INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT
);
INSERT INTO profile_new (user_id, sex, birth_date, height_cm, weight_kg, activity_level, goal, weekly_rate_kg,
  targets_mode, kcal_target, protein_g, carbs_g, fat_g, fiber_g, water_ml, onboarded, updated_at)
SELECT 1, sex, birth_date, height_cm, weight_kg, activity_level, goal, weekly_rate_kg,
  targets_mode, kcal_target, protein_g, carbs_g, fat_g, fiber_g, water_ml, onboarded, updated_at
FROM profile WHERE id = 1;
DROP TABLE profile;
ALTER TABLE profile_new RENAME TO profile;

CREATE TABLE weights_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  weight_kg REAL NOT NULL,
  note TEXT,
  UNIQUE (user_id, date)
);
INSERT INTO weights_new (id, user_id, date, weight_kg, note) SELECT id, 1, date, weight_kg, note FROM weights;
DROP TABLE weights;
ALTER TABLE weights_new RENAME TO weights;

CREATE TABLE measurements_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  waist_cm REAL,
  hips_cm REAL,
  chest_cm REAL,
  arm_cm REAL,
  thigh_cm REAL,
  neck_cm REAL,
  body_fat_pct REAL,
  UNIQUE (user_id, date)
);
INSERT INTO measurements_new (id, user_id, date, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct)
SELECT id, 1, date, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct FROM measurements;
DROP TABLE measurements;
ALTER TABLE measurements_new RENAME TO measurements;

-- ───────────── Aliments ─────────────
-- Catalogue partagé (swiss, off) : user_id NULL ; custom/recipe/ai : propriétaire obligatoire (CHECK).
-- Les produits OFF corrigés par l'utilisateur (user_modified = 1) deviennent des copies personnelles (custom)
-- de l'utilisateur n° 1 : le cache OFF redevient un catalogue neutre. Favoris et compteurs d'usage passent
-- dans user_food_stats ; les colonnes globales favorite/use_count/last_used_at/user_modified disparaissent.

DROP TABLE foods_fts;

CREATE TABLE foods_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('swiss', 'off', 'custom', 'recipe', 'ai')),
  source_id TEXT,
  barcode TEXT,
  name TEXT NOT NULL,
  brand TEXT,
  category TEXT,
  serving_g REAL,
  serving_label TEXT,
  kcal REAL NOT NULL DEFAULT 0,        -- valeurs pour 100 g
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  fiber_g REAL,
  sugars_g REAL,
  sat_fat_g REAL,
  salt_g REAL,
  micros TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, source_id),
  CHECK ((source IN ('swiss', 'off')) = (user_id IS NULL))
);
INSERT INTO foods_new (id, user_id, source, source_id, barcode, name, brand, category, serving_g, serving_label,
  kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, created_at, updated_at)
SELECT id,
  CASE WHEN source IN ('swiss', 'off') AND user_modified = 0 THEN NULL ELSE 1 END,
  CASE WHEN source IN ('swiss', 'off') AND user_modified = 1 THEN 'custom' ELSE source END,
  CASE WHEN source IN ('swiss', 'off') AND user_modified = 1 THEN NULL ELSE source_id END,
  barcode, name, brand, category, serving_g, serving_label,
  kcal, protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, created_at, updated_at
FROM foods;

CREATE TABLE user_food_stats (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  food_id INTEGER NOT NULL REFERENCES foods(id) ON DELETE CASCADE,
  favorite INTEGER NOT NULL DEFAULT 0,
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  PRIMARY KEY (user_id, food_id)
) WITHOUT ROWID;
INSERT INTO user_food_stats (user_id, food_id, favorite, use_count, last_used_at)
SELECT 1, id, favorite, use_count, last_used_at FROM foods
WHERE favorite = 1 OR use_count > 0 OR last_used_at IS NOT NULL;

DROP TABLE foods;
ALTER TABLE foods_new RENAME TO foods;

CREATE INDEX idx_foods_barcode ON foods(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_foods_source ON foods(source);
CREATE INDEX idx_foods_user ON foods(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_user_food_stats_recent ON user_food_stats(user_id, last_used_at) WHERE last_used_at IS NOT NULL;
CREATE INDEX idx_user_food_stats_favorite ON user_food_stats(user_id) WHERE favorite = 1;
CREATE INDEX idx_user_food_stats_food ON user_food_stats(food_id);

CREATE VIRTUAL TABLE foods_fts USING fts5(
  name, brand, category,
  content = 'foods', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);
INSERT INTO foods_fts (foods_fts) VALUES ('rebuild');

CREATE TRIGGER foods_fts_ai AFTER INSERT ON foods BEGIN
  INSERT INTO foods_fts (rowid, name, brand, category) VALUES (new.id, new.name, new.brand, new.category);
END;
CREATE TRIGGER foods_fts_ad AFTER DELETE ON foods BEGIN
  INSERT INTO foods_fts (foods_fts, rowid, name, brand, category) VALUES ('delete', old.id, old.name, old.brand, old.category);
END;
CREATE TRIGGER foods_fts_au AFTER UPDATE OF name, brand, category ON foods BEGIN
  INSERT INTO foods_fts (foods_fts, rowid, name, brand, category) VALUES ('delete', old.id, old.name, old.brand, old.category);
  INSERT INTO foods_fts (rowid, name, brand, category) VALUES (new.id, new.name, new.brand, new.category);
END;

-- ───────────── Journal ─────────────

CREATE TABLE diary_entries_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity_g REAL NOT NULL,
  kcal REAL NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  fiber_g REAL,
  sugars_g REAL,
  sat_fat_g REAL,
  salt_g REAL,
  micros TEXT NOT NULL DEFAULT '{}',
  per100 TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('search', 'barcode', 'photo', 'manual', 'favorite', 'recipe', 'quick')),
  created_at TEXT NOT NULL
);
INSERT INTO diary_entries_new (id, user_id, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g,
  fiber_g, sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at)
SELECT id, 1, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g,
  fiber_g, sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at
FROM diary_entries;
DROP TABLE diary_entries;
ALTER TABLE diary_entries_new RENAME TO diary_entries;
CREATE INDEX idx_diary_entries_user_date ON diary_entries(user_id, date, meal);
CREATE INDEX idx_diary_entries_food ON diary_entries(food_id);

CREATE TABLE water_entries_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  ml REAL NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO water_entries_new (id, user_id, date, ml, created_at) SELECT id, 1, date, ml, created_at FROM water_entries;
DROP TABLE water_entries;
ALTER TABLE water_entries_new RENAME TO water_entries;
CREATE INDEX idx_water_entries_user_date ON water_entries(user_id, date, created_at);

CREATE TABLE meal_favorites_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  meal TEXT CHECK (meal IS NULL OR meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  items TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
INSERT INTO meal_favorites_new (id, user_id, name, meal, items, created_at)
SELECT id, 1, name, meal, items, created_at FROM meal_favorites;
DROP TABLE meal_favorites;
ALTER TABLE meal_favorites_new RENAME TO meal_favorites;
CREATE INDEX idx_meal_favorites_user ON meal_favorites(user_id);

CREATE TABLE recipes_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  servings REAL NOT NULL DEFAULT 1,
  notes TEXT,
  items TEXT NOT NULL DEFAULT '[]',
  food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO recipes_new (id, user_id, name, servings, notes, items, food_id, created_at, updated_at)
SELECT id, 1, name, servings, notes, items, food_id, created_at, updated_at FROM recipes;
DROP TABLE recipes;
ALTER TABLE recipes_new RENAME TO recipes;
CREATE INDEX idx_recipes_user ON recipes(user_id);

-- ───────────── Exercices & entraînement ─────────────

CREATE TABLE exercises_new (
  id TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL : catalogue ; propriétaire des exercices perso
  name_en TEXT NOT NULL,
  name_fr TEXT,
  category TEXT,
  level TEXT,
  force TEXT,
  mechanic TEXT,
  equipment TEXT,
  primary_muscles TEXT NOT NULL DEFAULT '[]',
  secondary_muscles TEXT NOT NULL DEFAULT '[]',
  instructions_en TEXT NOT NULL DEFAULT '[]',
  instructions_fr TEXT,
  images TEXT NOT NULL DEFAULT '[]',
  custom INTEGER NOT NULL DEFAULT 0,
  sort_name TEXT NOT NULL DEFAULT '',
  CHECK ((custom = 1) = (user_id IS NOT NULL))
);
INSERT INTO exercises_new (id, user_id, name_en, name_fr, category, level, force, mechanic, equipment, primary_muscles,
  secondary_muscles, instructions_en, instructions_fr, images, custom, sort_name)
SELECT id, CASE WHEN custom = 1 THEN 1 ELSE NULL END, name_en, name_fr, category, level, force, mechanic, equipment,
  primary_muscles, secondary_muscles, instructions_en, instructions_fr, images, custom, sort_name
FROM exercises;
DROP TABLE exercises;
ALTER TABLE exercises_new RENAME TO exercises;
CREATE INDEX idx_exercises_sort ON exercises(sort_name);
CREATE INDEX idx_exercises_user ON exercises(user_id) WHERE user_id IS NOT NULL;
-- exercises_fts (index autonome portant exercise_id) est conservé tel quel.

CREATE TABLE programs_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL : programme tout fait (builtin)
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('builtin', 'ai', 'custom')),
  builtin_key TEXT UNIQUE,
  days_per_week INTEGER NOT NULL,
  level TEXT,
  goal TEXT,
  days TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK ((source = 'builtin') = (user_id IS NULL))
);
INSERT INTO programs_new (id, user_id, name, description, source, builtin_key, days_per_week, level, goal, days,
  created_at, updated_at)
SELECT id, CASE WHEN source = 'builtin' THEN NULL ELSE 1 END, name, description, source, builtin_key, days_per_week,
  level, goal, days, created_at, updated_at
FROM programs;

-- État d'un programme pour un utilisateur : actif (un seul par utilisateur), prochain jour de la rotation.
CREATE TABLE user_program_state (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  program_id INTEGER NOT NULL REFERENCES programs(id) ON DELETE CASCADE,
  active INTEGER NOT NULL DEFAULT 0,
  next_day_index INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, program_id)
) WITHOUT ROWID;
INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at)
SELECT 1, id, active, next_day_index, updated_at FROM programs WHERE active = 1 OR next_day_index <> 0;

DROP TABLE programs;
ALTER TABLE programs_new RENAME TO programs;
CREATE INDEX idx_programs_user ON programs(user_id) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_user_program_state_active ON user_program_state(user_id) WHERE active = 1;
CREATE INDEX idx_user_program_state_program ON user_program_state(program_id);

CREATE TABLE workout_templates_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  notes TEXT,
  exercises TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT INTO workout_templates_new (id, user_id, name, notes, exercises, created_at, updated_at)
SELECT id, 1, name, notes, exercises, created_at, updated_at FROM workout_templates;
DROP TABLE workout_templates;
ALTER TABLE workout_templates_new RENAME TO workout_templates;
CREATE INDEX idx_workout_templates_user ON workout_templates(user_id, updated_at);

CREATE TABLE workouts_new (
  id TEXT PRIMARY KEY,                 -- UUID généré par le client (unique tous utilisateurs confondus)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'done')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  template_id INTEGER,
  program_id INTEGER,
  program_day_index INTEGER,
  notes TEXT,
  updated_at TEXT NOT NULL,
  new_records INTEGER NOT NULL DEFAULT 0,
  program_advanced INTEGER NOT NULL DEFAULT 0,
  UNIQUE (id, user_id)                 -- cible de la clé étrangère composite des séries
);
INSERT INTO workouts_new (id, user_id, name, status, started_at, ended_at, template_id, program_id, program_day_index,
  notes, updated_at, new_records, program_advanced)
SELECT id, 1, name, status, started_at, ended_at, template_id, program_id, program_day_index,
  notes, updated_at, new_records, program_advanced
FROM workouts;

-- Les séries portent aussi user_id (filtrage direct) ; la clé étrangère composite garantit qu'il est celui de la séance.
CREATE TABLE workout_sets_new (
  id TEXT PRIMARY KEY,                 -- UUID généré par le client
  workout_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL,
  exercise_order INTEGER NOT NULL,
  set_index INTEGER NOT NULL,
  reps INTEGER,
  weight_kg REAL,
  rest_s INTEGER,
  done INTEGER NOT NULL DEFAULT 0,
  is_warmup INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  FOREIGN KEY (workout_id, user_id) REFERENCES workouts(id, user_id) ON DELETE CASCADE
);
INSERT INTO workout_sets_new (id, workout_id, user_id, exercise_id, exercise_order, set_index, reps, weight_kg, rest_s,
  done, is_warmup, completed_at)
SELECT id, workout_id, 1, exercise_id, exercise_order, set_index, reps, weight_kg, rest_s, done, is_warmup, completed_at
FROM workout_sets;

DROP TABLE workout_sets;
DROP TABLE workouts;
ALTER TABLE workouts_new RENAME TO workouts;
ALTER TABLE workout_sets_new RENAME TO workout_sets;
CREATE INDEX idx_workouts_user_status_started ON workouts(user_id, status, started_at);
CREATE INDEX idx_workout_sets_workout ON workout_sets(workout_id, exercise_order, set_index);
CREATE INDEX idx_workout_sets_user_exercise ON workout_sets(user_id, exercise_id);

-- ───────────── Notifications ─────────────

CREATE TABLE push_subscriptions_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);
INSERT INTO push_subscriptions_new (id, user_id, endpoint, p256dh, auth, user_agent, created_at)
SELECT id, 1, endpoint, p256dh, auth, user_agent, created_at FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_new RENAME TO push_subscriptions;
CREATE INDEX idx_push_subscriptions_user ON push_subscriptions(user_id);

CREATE TABLE reminders_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('meal', 'workout', 'water', 'custom')),
  label TEXT NOT NULL,
  time TEXT NOT NULL,
  days TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]',
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired_on TEXT
);
INSERT INTO reminders_new (id, user_id, kind, label, time, days, enabled, last_fired_on)
SELECT id, 1, kind, label, time, days, enabled, last_fired_on FROM reminders;
DROP TABLE reminders;
ALTER TABLE reminders_new RENAME TO reminders;
CREATE INDEX idx_reminders_user ON reminders(user_id, time);
CREATE INDEX idx_reminders_enabled ON reminders(enabled) WHERE enabled = 1;

-- Rappels par défaut : drapeau désormais par utilisateur.
INSERT INTO meta (key, value) SELECT 'reminders_defaults_seeded:1', value FROM meta WHERE key = 'reminders_defaults_seeded';
DELETE FROM meta WHERE key = 'reminders_defaults_seeded';

CREATE TABLE scheduled_pushes_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,                  -- rest_timer (un seul en attente par utilisateur)
  fire_at TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  sent INTEGER NOT NULL DEFAULT 0
);
INSERT INTO scheduled_pushes_new (id, user_id, kind, fire_at, payload, sent)
SELECT id, 1, kind, fire_at, payload, sent FROM scheduled_pushes;
DROP TABLE scheduled_pushes;
ALTER TABLE scheduled_pushes_new RENAME TO scheduled_pushes;
CREATE INDEX idx_scheduled_pushes_pending ON scheduled_pushes(sent, fire_at);
CREATE INDEX idx_scheduled_pushes_user_kind ON scheduled_pushes(user_id, kind);

-- ───────────── Suivi IA ─────────────

CREATE TABLE ai_usage_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
INSERT INTO ai_usage_new (id, user_id, kind, model, input_tokens, output_tokens, created_at)
SELECT id, 1, kind, model, input_tokens, output_tokens, created_at FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_new RENAME TO ai_usage;
CREATE INDEX idx_ai_usage_user_created ON ai_usage(user_id, created_at);
