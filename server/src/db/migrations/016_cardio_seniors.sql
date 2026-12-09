-- 016 — phase 18 (entraînement) : cardio, exercices au temps et sans charge, programmes doux (seniors).
-- Voir docs/CARDIO.md, docs/SENIORS.md et docs/DECISIONS.md.

-- ───────────── Exercices : mesure, charge, consignes traduites ─────────────
-- `measure` : 'reps' (défaut) ou 'time' (durée en secondes : tenue unipodale, étirement…).
-- `loadable` : 0 = exercice sans charge (catalogue maison seniors) → pas de champ charge, aucune progression en charge.
-- `texts_i18n` : consignes et consignes de sécurité rédigées dans les 4 langues (catalogue maison) :
--   {"fr": {"instructions": […], "safety": […]}, "de": {…}, "it": {…}, "en": {…}} ; NULL pour free-exercise-db.
ALTER TABLE exercises ADD COLUMN measure TEXT NOT NULL DEFAULT 'reps' CHECK (measure IN ('reps', 'time'));
ALTER TABLE exercises ADD COLUMN loadable INTEGER NOT NULL DEFAULT 1 CHECK (loadable IN (0, 1));
ALTER TABLE exercises ADD COLUMN texts_i18n TEXT;

-- ───────────── Séries au temps ─────────────
ALTER TABLE workout_sets ADD COLUMN duration_s INTEGER CHECK (duration_s IS NULL OR duration_s BETWEEN 0 AND 3600);
ALTER TABLE workout_sets ADD COLUMN target_duration_s INTEGER CHECK (target_duration_s IS NULL OR target_duration_s BETWEEN 0 AND 3600);

-- ───────────── Programmes doux ─────────────
-- 1 : programme doux (seniors), mis en avant en mode grand confort ; conservé par la duplication.
ALTER TABLE programs ADD COLUMN gentle INTEGER NOT NULL DEFAULT 0 CHECK (gentle IN (0, 1));

-- ───────────── Préférence : ajouter l'énergie du cardio à l'objectif affiché ─────────────
-- Désactivée par défaut : l'objectif calorique n'est jamais modifié automatiquement (docs/DECISIONS.md).
ALTER TABLE user_preferences ADD COLUMN activity_to_target INTEGER NOT NULL DEFAULT 0 CHECK (activity_to_target IN (0, 1));

-- ───────────── Cardio ─────────────
-- Identifiant = UUID généré par le client (saisie hors ligne, synchronisation idempotente par PUT).
-- Stockage métrique : secondes, mètres, bpm ; énergie estimée en kcal (MET × poids × durée, recalculée à l'écriture).
CREATE TABLE cardio_sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity TEXT NOT NULL CHECK (activity IN ('run', 'ride_outdoor', 'ride_indoor', 'walk', 'hike', 'swim', 'row', 'elliptical', 'other')),
  started_at TEXT NOT NULL,
  date TEXT NOT NULL, -- jour local (fuseau de l'utilisateur au moment de l'enregistrement)
  duration_s INTEGER NOT NULL CHECK (duration_s BETWEEN 1 AND 86400),
  distance_m REAL CHECK (distance_m IS NULL OR distance_m BETWEEN 0 AND 1000000),
  elevation_m REAL CHECK (elevation_m IS NULL OR elevation_m BETWEEN 0 AND 20000),
  avg_hr INTEGER CHECK (avg_hr IS NULL OR avg_hr BETWEEN 30 AND 250),
  rpe INTEGER CHECK (rpe IS NULL OR rpe BETWEEN 1 AND 10),
  notes TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  met REAL NOT NULL,
  energy_kcal REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_cardio_user_date ON cardio_sessions(user_id, date);
CREATE INDEX idx_cardio_user_started ON cardio_sessions(user_id, started_at);

-- Import du catalogue maison et des programmes doux au prochain démarrage.
DELETE FROM meta WHERE key = 'house_exercises_version';
