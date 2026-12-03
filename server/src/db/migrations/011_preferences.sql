-- 011 — préférences utilisateur (phase 12, docs/LANCEMENT_PUBLIC.md) : langue, pays, fuseau horaire, unités,
-- thème, mode « grand confort », repas (noms et parts de l'objectif), cartes de remerciement.
-- Une ligne par utilisateur (suppression en cascade avec le compte). Les valeurs sont validées par zod
-- (services/preferences.ts) ; les CHECK ne sont qu'un filet de sécurité.

CREATE TABLE user_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  locale TEXT NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr', 'de', 'it', 'en')),
  region TEXT NOT NULL DEFAULT 'CH' CHECK (length(region) = 2 AND region = upper(region)),
  timezone TEXT NOT NULL DEFAULT 'Europe/Zurich' CHECK (length(timezone) BETWEEN 1 AND 64),
  unit_system TEXT NOT NULL DEFAULT 'metric' CHECK (unit_system IN ('metric', 'imperial')),
  energy_unit TEXT NOT NULL DEFAULT 'kcal' CHECK (energy_unit IN ('kcal', 'kj')),
  theme TEXT NOT NULL DEFAULT 'auto' CHECK (theme IN ('auto', 'light', 'dark')),
  comfort INTEGER NOT NULL DEFAULT 0 CHECK (comfort IN (0, 1)),
  -- JSON : MealSlotPreference[] (1 à 8 prises) ; défaut : les 4 repas standard, parts 25/35/30/10 %.
  meals TEXT NOT NULL DEFAULT '[{"key":"breakfast","label":null,"enabled":true,"share":0.25},{"key":"lunch","label":null,"enabled":true,"share":0.35},{"key":"dinner","label":null,"enabled":true,"share":0.3},{"key":"snack","label":null,"enabled":true,"share":0.1}]',
  donation_prompts INTEGER NOT NULL DEFAULT 1 CHECK (donation_prompts IN (0, 1)),
  updated_at TEXT NOT NULL
);

-- Comptes existants : valeurs par défaut (fr, CH, Europe/Zurich, métrique, kcal, thème automatique).
INSERT INTO user_preferences (user_id, updated_at)
SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM users;

-- Rappels de repas : repas standard associé (libellé par défaut selon la langue, le pays et les noms de repas
-- choisis). NULL : libellé libre saisi par l'utilisateur.
ALTER TABLE reminders ADD COLUMN meal_key TEXT CHECK (meal_key IS NULL OR meal_key IN ('breakfast', 'lunch', 'dinner', 'snack'));
UPDATE reminders SET meal_key = 'breakfast' WHERE kind = 'meal' AND label = 'Petit-déjeuner';
UPDATE reminders SET meal_key = 'lunch' WHERE kind = 'meal' AND label = 'Dîner';
UPDATE reminders SET meal_key = 'dinner' WHERE kind = 'meal' AND label = 'Souper';
