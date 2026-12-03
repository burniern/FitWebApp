-- 010 — coach de musculation (phase 11, docs/COACH.md §6) : lieux, matériel réellement disponible, liens
-- exercice ↔ équipement, fourchettes par exercice ; lieu de la séance et équipement / cibles par série.
-- Toutes les tables sont personnelles (user_id, suppression en cascade avec le compte). Les clés étrangères
-- composites (id, user_id) garantissent qu'un équipement ou un lien n'appartient qu'au propriétaire du lieu.

CREATE TABLE gym_locations (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, user_id)
);
CREATE INDEX idx_gym_locations_user ON gym_locations(user_id);
-- Un seul lieu par défaut par utilisateur.
CREATE UNIQUE INDEX idx_gym_locations_default ON gym_locations(user_id) WHERE is_default = 1;

CREATE TABLE gym_equipment (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dumbbells', 'barbell', 'machine', 'kettlebells', 'bands', 'bodyweight')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  settings TEXT NOT NULL DEFAULT '{}', -- réglages JSON (GymEquipmentConfig sans `kind`), validés par zod
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, user_id),
  FOREIGN KEY (location_id, user_id) REFERENCES gym_locations(id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_gym_equipment_location ON gym_equipment(location_id, user_id);
CREATE INDEX idx_gym_equipment_user ON gym_equipment(user_id);

CREATE TABLE exercise_equipment_link (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL,
  equipment_id INTEGER NOT NULL,
  location_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, location_id, exercise_id), -- un équipement par exercice et par lieu
  FOREIGN KEY (equipment_id, user_id) REFERENCES gym_equipment(id, user_id) ON DELETE CASCADE,
  FOREIGN KEY (location_id, user_id) REFERENCES gym_locations(id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_exercise_equipment_link_equipment ON exercise_equipment_link(equipment_id, user_id);
CREATE INDEX idx_exercise_equipment_link_location ON exercise_equipment_link(location_id, user_id);

-- Fourchette et méthode par exercice (NULL : non personnalisée), dernière cible enregistrée.
CREATE TABLE exercise_targets (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL,
  rep_min INTEGER CHECK (rep_min IS NULL OR rep_min BETWEEN 1 AND 100),
  rep_max INTEGER CHECK (rep_max IS NULL OR rep_max BETWEEN 1 AND 100),
  work_sets INTEGER CHECK (work_sets IS NULL OR work_sets BETWEEN 1 AND 10),
  method TEXT NOT NULL DEFAULT 'double_progression' CHECK (method IN ('double_progression')),
  last_target TEXT, -- JSON { weight_kg, reps[], workout_id, at }
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, exercise_id),
  CHECK (rep_min IS NULL OR rep_max IS NULL OR rep_min <= rep_max)
) WITHOUT ROWID;

-- Lieu de la séance et équipement / cibles du coach par série (facultatifs ; propriété vérifiée par le code).
-- Suppression d'un lieu ou d'un équipement : l'historique est conservé, la référence passe à NULL.
ALTER TABLE workouts ADD COLUMN location_id INTEGER REFERENCES gym_locations(id) ON DELETE SET NULL;
ALTER TABLE workout_sets ADD COLUMN equipment_id INTEGER REFERENCES gym_equipment(id) ON DELETE SET NULL;
ALTER TABLE workout_sets ADD COLUMN target_reps INTEGER;
ALTER TABLE workout_sets ADD COLUMN target_weight_kg REAL;
CREATE INDEX idx_workout_sets_user_exercise_equipment ON workout_sets(user_id, exercise_id, equipment_id);
CREATE INDEX idx_workouts_location ON workouts(location_id) WHERE location_id IS NOT NULL;
CREATE INDEX idx_workout_sets_equipment ON workout_sets(equipment_id) WHERE equipment_id IS NOT NULL;
