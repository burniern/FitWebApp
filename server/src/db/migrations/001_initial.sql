-- 001 — schéma initial complet (docs/ARCHITECTURE.md §5).
-- Unités : g, kg, ml, cm, kcal. Jours 'YYYY-MM-DD', horodatages ISO 8601 UTC.

CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE auth_sessions (
  id TEXT PRIMARY KEY,               -- sha256 (hex) du jeton du cookie
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  user_agent TEXT
);
CREATE INDEX idx_auth_sessions_expires ON auth_sessions(expires_at);

-- ───────────── Profil & corps ─────────────

CREATE TABLE profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  sex TEXT CHECK (sex IN ('male', 'female')),
  birth_date TEXT,
  height_cm REAL,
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

CREATE TABLE weights (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL UNIQUE,
  weight_kg REAL NOT NULL,
  note TEXT
);

CREATE TABLE measurements (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL UNIQUE,
  waist_cm REAL,
  hips_cm REAL,
  chest_cm REAL,
  arm_cm REAL,
  thigh_cm REAL,
  neck_cm REAL,
  body_fat_pct REAL
);

-- ───────────── Aliments ─────────────

CREATE TABLE foods (
  id INTEGER PRIMARY KEY,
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
  micros TEXT NOT NULL DEFAULT '{}',   -- JSON {cle: valeur pour 100 g}
  favorite INTEGER NOT NULL DEFAULT 0,
  use_count INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (source, source_id)
);
CREATE INDEX idx_foods_barcode ON foods(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_foods_last_used ON foods(last_used_at) WHERE last_used_at IS NOT NULL;
CREATE INDEX idx_foods_favorite ON foods(favorite) WHERE favorite = 1;

-- Index plein texte à contenu externe (content=foods), synchronisé par triggers.
CREATE VIRTUAL TABLE foods_fts USING fts5(
  name, brand, category,
  content = 'foods', content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2'
);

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

CREATE TABLE diary_entries (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity_g REAL NOT NULL,
  -- valeurs déjà calculées pour quantity_g (instantané)
  kcal REAL NOT NULL DEFAULT 0,
  protein_g REAL NOT NULL DEFAULT 0,
  carbs_g REAL NOT NULL DEFAULT 0,
  fat_g REAL NOT NULL DEFAULT 0,
  fiber_g REAL,
  sugars_g REAL,
  sat_fat_g REAL,
  salt_g REAL,
  micros TEXT NOT NULL DEFAULT '{}',
  per100 TEXT NOT NULL,                -- JSON nutriments pour 100 g
  origin TEXT NOT NULL CHECK (origin IN ('search', 'barcode', 'photo', 'manual', 'favorite', 'recipe', 'quick')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_diary_entries_date ON diary_entries(date, meal);
CREATE INDEX idx_diary_entries_food ON diary_entries(food_id);

CREATE TABLE water_entries (
  id INTEGER PRIMARY KEY,
  date TEXT NOT NULL,
  ml REAL NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_water_entries_date ON water_entries(date);

CREATE TABLE meal_favorites (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  meal TEXT CHECK (meal IS NULL OR meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  items TEXT NOT NULL DEFAULT '[]',    -- JSON MealItem[]
  created_at TEXT NOT NULL
);

CREATE TABLE recipes (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  servings REAL NOT NULL DEFAULT 1,
  notes TEXT,
  items TEXT NOT NULL DEFAULT '[]',    -- JSON MealItem[]
  food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL, -- aliment source='recipe' synchronisé
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ───────────── Exercices & entraînement ─────────────

CREATE TABLE exercises (
  id TEXT PRIMARY KEY,                 -- slug free-exercise-db ou custom-xxx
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
  images TEXT NOT NULL DEFAULT '[]',   -- JSON chemins relatifs
  custom INTEGER NOT NULL DEFAULT 0
);

-- Index plein texte autonome ; rowid = exercises.rowid. Alimenté par le code applicatif
-- (muscles = libellés français + clés), car les libellés ne sont pas en base.
CREATE VIRTUAL TABLE exercises_fts USING fts5(
  name_fr, name_en, muscles,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE programs (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('builtin', 'ai', 'custom')),
  builtin_key TEXT UNIQUE,
  days_per_week INTEGER NOT NULL,
  level TEXT,
  goal TEXT,
  days TEXT NOT NULL DEFAULT '[]',     -- JSON ProgramDay[]
  active INTEGER NOT NULL DEFAULT 0,
  next_day_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE workout_templates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  notes TEXT,
  exercises TEXT NOT NULL DEFAULT '[]', -- JSON TemplateExercise[]
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE workouts (
  id TEXT PRIMARY KEY,                 -- UUID généré par le client
  name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'done')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  template_id INTEGER,
  program_id INTEGER,
  program_day_index INTEGER,
  notes TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_workouts_started ON workouts(started_at);
CREATE INDEX idx_workouts_status ON workouts(status);

CREATE TABLE workout_sets (
  id TEXT PRIMARY KEY,                 -- UUID généré par le client
  workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL,
  exercise_order INTEGER NOT NULL,
  set_index INTEGER NOT NULL,
  reps INTEGER,
  weight_kg REAL,
  rest_s INTEGER,
  done INTEGER NOT NULL DEFAULT 0,
  is_warmup INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT
);
CREATE INDEX idx_workout_sets_workout ON workout_sets(workout_id, exercise_order, set_index);
CREATE INDEX idx_workout_sets_exercise ON workout_sets(exercise_id);

-- ───────────── Notifications ─────────────

CREATE TABLE push_subscriptions (
  id INTEGER PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE reminders (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('meal', 'workout', 'water', 'custom')),
  label TEXT NOT NULL,
  time TEXT NOT NULL,                  -- 'HH:MM' heure locale (TZ)
  days TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]', -- JSON, 1 = lundi
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired_on TEXT
);

CREATE TABLE scheduled_pushes (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                  -- rest_timer
  fire_at TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  sent INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_scheduled_pushes_pending ON scheduled_pushes(sent, fire_at);

-- ───────────── Suivi IA ─────────────

CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_ai_usage_created ON ai_usage(created_at);
