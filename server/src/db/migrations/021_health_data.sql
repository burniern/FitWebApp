-- 021 — phase 21 (santé et données) : bien-être en saisie rapide, tension artérielle, jetons des Raccourcis iPhone.
-- Voir docs/DONNEES.md, docs/SECURITE.md §6 et docs/DECISIONS.md. Suivi personnel uniquement : aucun conseil médical.
-- Stockage métrique / unités internationales : minutes, pas, mmHg, bpm.

-- ───────────── Réglages du suivi bien-être (un enregistrement par compte, valeurs par défaut sans ligne) ─────────────
-- `enabled` : sommeil, pas, énergie, humeur (activé par défaut) ;
-- `vitals_enabled` : tension artérielle et fréquence cardiaque au repos (désactivé par défaut, données plus sensibles) ;
-- `today_card` : carte compacte sur « Aujourd'hui » (désactivée par défaut, l'écran reste sobre).
CREATE TABLE wellbeing_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  vitals_enabled INTEGER NOT NULL DEFAULT 0 CHECK (vitals_enabled IN (0, 1)),
  today_card INTEGER NOT NULL DEFAULT 0 CHECK (today_card IN (0, 1)),
  updated_at TEXT NOT NULL
);

-- ───────────── Bien-être du jour : une valeur par jour et par mesure ─────────────
-- Échelles simples de 1 à 5 (qualité du sommeil, énergie, humeur). NULL : non renseigné.
CREATE TABLE wellbeing_days (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  sleep_min INTEGER CHECK (sleep_min IS NULL OR sleep_min BETWEEN 0 AND 1440),
  sleep_quality INTEGER CHECK (sleep_quality IS NULL OR sleep_quality BETWEEN 1 AND 5),
  steps INTEGER CHECK (steps IS NULL OR steps BETWEEN 0 AND 150000),
  energy INTEGER CHECK (energy IS NULL OR energy BETWEEN 1 AND 5),
  mood INTEGER CHECK (mood IS NULL OR mood BETWEEN 1 AND 5),
  resting_hr INTEGER CHECK (resting_hr IS NULL OR resting_hr BETWEEN 25 AND 220),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, date)
);

-- ───────────── Tension artérielle : plusieurs mesures par jour ─────────────
-- `measured_at` : instant UTC à la minute ; `date` : jour local (fuseau des préférences au moment de la saisie).
-- Unicité (user_id, measured_at) : détection des doublons à l'import.
CREATE TABLE blood_pressure (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  measured_at TEXT NOT NULL,
  date TEXT NOT NULL,
  systolic INTEGER NOT NULL CHECK (systolic BETWEEN 60 AND 260),
  diastolic INTEGER NOT NULL CHECK (diastolic BETWEEN 30 AND 160),
  pulse INTEGER CHECK (pulse IS NULL OR pulse BETWEEN 25 AND 220),
  note TEXT CHECK (note IS NULL OR length(note) <= 200),
  created_at TEXT NOT NULL,
  CHECK (diastolic < systolic),
  UNIQUE (user_id, measured_at)
);
CREATE INDEX idx_blood_pressure_user_date ON blood_pressure(user_id, date);

-- ───────────── Jetons d'accès personnels des Raccourcis iPhone ─────────────
-- Jeton de 256 bits affiché une seule fois ; seul son SHA-256 est stocké. `prefix` : 8 premiers caractères (aide à
-- reconnaître un jeton, sans permettre de le reconstituer). Portées : liste JSON parmi water:write, weight:write,
-- steps:write, wellbeing:write (jamais de lecture). Révocable (`revoked_at`), expiration obligatoire.
CREATE TABLE shortcut_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  token_hash TEXT NOT NULL UNIQUE,
  prefix TEXT NOT NULL,
  scopes TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_used_at TEXT,
  use_count INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT
);
CREATE INDEX idx_shortcut_tokens_user ON shortcut_tokens(user_id);
