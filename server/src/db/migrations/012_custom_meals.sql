-- migrate: foreign_keys=off
-- 012 — prises supplémentaires dans le journal (phase 13) : les entrées du journal et les repas favoris acceptent,
-- en plus des 4 repas standard, les clés `custom_<n>` définies dans les préférences (`user_preferences.meals`).
-- La présence de la clé dans les préférences de l'utilisateur est vérifiée par le serveur (zod, routes du journal) ;
-- le CHECK n'est qu'un filet de sécurité sur la forme de la clé.
--
-- Tables recréées (procédure « 12 étapes » de SQLite) ; `batch_slots.logged_entry_id` continue de référencer
-- `diary_entries` (même nom, mêmes identifiants), vérifié par `PRAGMA foreign_key_check`.

CREATE TABLE diary_entries_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (
    meal IN ('breakfast', 'lunch', 'dinner', 'snack')
    OR (meal GLOB 'custom_[1-9]*' AND substr(meal, 8) NOT GLOB '*[^0-9]*' AND length(meal) <= 11)
  ),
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
SELECT id, user_id, date, meal, food_id, name, quantity_g, kcal, protein_g, carbs_g, fat_g,
  fiber_g, sugars_g, sat_fat_g, salt_g, micros, per100, origin, created_at
FROM diary_entries;
DROP TABLE diary_entries;
ALTER TABLE diary_entries_new RENAME TO diary_entries;
CREATE INDEX idx_diary_entries_user_date ON diary_entries(user_id, date, meal);
CREATE INDEX idx_diary_entries_food ON diary_entries(food_id);

CREATE TABLE meal_favorites_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  meal TEXT CHECK (
    meal IS NULL
    OR meal IN ('breakfast', 'lunch', 'dinner', 'snack')
    OR (meal GLOB 'custom_[1-9]*' AND substr(meal, 8) NOT GLOB '*[^0-9]*' AND length(meal) <= 11)
  ),
  items TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
INSERT INTO meal_favorites_new (id, user_id, name, meal, items, created_at)
SELECT id, user_id, name, meal, items, created_at FROM meal_favorites;
DROP TABLE meal_favorites;
ALTER TABLE meal_favorites_new RENAME TO meal_favorites;
CREATE INDEX idx_meal_favorites_user ON meal_favorites(user_id);
