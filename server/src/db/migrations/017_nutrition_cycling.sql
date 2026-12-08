-- 017 — objectifs différents les jours d'entraînement et les jours de repos (« cyclage », phase 18, shared/cycling.ts).
-- Le calcul (objectifs des deux types de jours, moyenne hebdomadaire égale à l'objectif de base) n'est pas stocké :
-- il est refait à chaque lecture à partir des objectifs de base (automatiques ou manuels, table `profile`).
-- Valeurs validées par zod (routes/cycling.ts) ; les CHECK ne sont qu'un filet de sécurité.

-- Réglage par utilisateur (absent : désactivé, valeurs par défaut de DEFAULT_CYCLING).
CREATE TABLE nutrition_cycling (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  gap_mode TEXT NOT NULL DEFAULT 'preset' CHECK (gap_mode IN ('preset', 'custom')),
  gap_kcal INTEGER NOT NULL DEFAULT 400 CHECK (gap_kcal BETWEEN 0 AND 1500),
  split TEXT NOT NULL DEFAULT 'carbs' CHECK (split IN ('carbs', 'proportional')),
  training_days_source TEXT NOT NULL DEFAULT 'program' CHECK (training_days_source IN ('program', 'manual')),
  training_days_per_week INTEGER NOT NULL DEFAULT 3 CHECK (training_days_per_week BETWEEN 1 AND 6),
  updated_at TEXT NOT NULL
);

-- Type d'un jour choisi par l'utilisateur (prioritaire sur la détection : séance faite ou prévue).
CREATE TABLE day_types (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('training', 'rest')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, date)
);
