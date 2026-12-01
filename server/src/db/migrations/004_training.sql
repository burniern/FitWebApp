-- 004 — entraînement (phase 4).
-- L'index plein texte des exercices de la migration 001 reposait sur le rowid implicite de `exercises`
-- (clé primaire TEXT) : ce rowid peut être renuméroté par un VACUUM. On le remplace par un index
-- autonome qui porte l'identifiant de l'exercice (colonne non indexée), avec index de préfixes.
DROP TABLE IF EXISTS exercises_fts;
CREATE VIRTUAL TABLE exercises_fts USING fts5(
  exercise_id UNINDEXED,
  name_fr, name_en, muscles,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);

-- Nom de tri sans accents ni casse (« Écarté » trié avec les « E »).
ALTER TABLE exercises ADD COLUMN sort_name TEXT NOT NULL DEFAULT '';
CREATE INDEX idx_exercises_sort ON exercises(sort_name);

-- Nombre de records battus lors de la séance (calculé à la fin de la séance).
ALTER TABLE workouts ADD COLUMN new_records INTEGER NOT NULL DEFAULT 0;
-- 1 quand la fin de séance a déjà fait avancer la rotation du programme (fin idempotente).
ALTER TABLE workouts ADD COLUMN program_advanced INTEGER NOT NULL DEFAULT 0;

CREATE INDEX idx_programs_active ON programs(active);
CREATE INDEX idx_scheduled_pushes_kind ON scheduled_pushes(kind);

-- Force la (ré)importation des exercices et la reconstruction de l'index au prochain démarrage.
DELETE FROM meta WHERE key = 'exercises_version';
