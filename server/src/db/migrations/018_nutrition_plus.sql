-- migrate: foreign_keys = off
-- 018 — « Nutrition + » (phase 19, docs/IDEES.md) : copie de repas, bilan hebdomadaire, jeûne intermittent, plats de
-- restaurant (base Ciqual de l'ANSES) et mémoire des corrections de l'analyse photo.
-- Valeurs validées par zod côté serveur ; les CHECK ne sont qu'un filet de sécurité.

-- ───────────── Aliments : source « ciqual », plats composés, portion documentée ─────────────
-- La contrainte CHECK de `foods.source` impose de recréer la table (procédure SQLite, clés étrangères suspendues).
-- Les identifiants sont conservés : l'index plein texte (FTS5 sans contenu, rowid = foods.id) reste valable.
--   dish           : 1 = plat composé (« Restaurant / plats » : groupe 01 et pâtisseries de Ciqual, catégorie
--                    « Plats » de la base suisse) ;
--   serving_source : origine documentée de `serving_g` pour le catalogue ('menuch' : médiane par occasion de
--                    consommation, Bulletin nutritionnel suisse 2021, OSAV) ; NULL pour les autres aliments.
DROP VIEW IF EXISTS foods_fts_source;

CREATE TABLE foods_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('swiss', 'off', 'ciqual', 'custom', 'recipe', 'ai')),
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
  i18n TEXT,
  dish INTEGER NOT NULL DEFAULT 0 CHECK (dish IN (0, 1)),
  serving_source TEXT CHECK (serving_source IS NULL OR serving_source IN ('menuch')),
  UNIQUE (source, source_id),
  CHECK ((source IN ('swiss', 'off', 'ciqual')) = (user_id IS NULL))
);
INSERT INTO foods_new (id, user_id, source, source_id, barcode, name, brand, category, serving_g, serving_label, kcal,
  protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, created_at, updated_at, i18n)
SELECT id, user_id, source, source_id, barcode, name, brand, category, serving_g, serving_label, kcal,
  protein_g, carbs_g, fat_g, fiber_g, sugars_g, sat_fat_g, salt_g, micros, created_at, updated_at, i18n
FROM foods;
DROP TABLE foods;
ALTER TABLE foods_new RENAME TO foods;

CREATE INDEX idx_foods_barcode ON foods(barcode) WHERE barcode IS NOT NULL;
CREATE INDEX idx_foods_source ON foods(source);
CREATE INDEX idx_foods_user ON foods(user_id) WHERE user_id IS NOT NULL;
CREATE INDEX idx_foods_dish ON foods(dish) WHERE dish = 1;

-- Vue et déclencheurs de l'index plein texte (identiques à la migration 013).
CREATE VIEW foods_fts_source AS
SELECT
  f.id AS id,
  f.name AS name,
  f.brand AS brand,
  trim(
    coalesce(f.category, '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.fr.category'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.de.category'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.it.category'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.en.category'), '')
  ) AS category,
  json_extract(f.i18n, '$.fr.name') AS name_fr,
  json_extract(f.i18n, '$.de.name') AS name_de,
  json_extract(f.i18n, '$.it.name') AS name_it,
  json_extract(f.i18n, '$.en.name') AS name_en,
  trim(
    coalesce(json_extract(f.i18n, '$.fr.synonyms'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.de.synonyms'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.it.synonyms'), '') || ' ' ||
    coalesce(json_extract(f.i18n, '$.en.synonyms'), '') || ' ' ||
    replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
      coalesce(f.name, '') || ' ' ||
      coalesce(json_extract(f.i18n, '$.fr.name'), '') || ' ' ||
      coalesce(json_extract(f.i18n, '$.de.name'), '') || ' ' ||
      coalesce(json_extract(f.i18n, '$.de.synonyms'), '') || ' ' ||
      coalesce(json_extract(f.i18n, '$.it.name'), '') || ' ' ||
      coalesce(json_extract(f.i18n, '$.en.name'), ''),
      'ß', 'ss'), 'ẞ', 'SS'), 'ä', 'ae'), 'ö', 'oe'), 'ü', 'ue'), 'Ä', 'Ae'), 'Ö', 'Oe'), 'Ü', 'Ue'),
      'œ', 'oe'), 'Œ', 'Oe'), 'æ', 'ae'), 'Æ', 'Ae')
  ) AS extra
FROM foods f;

CREATE TRIGGER foods_fts_ai AFTER INSERT ON foods BEGIN
  INSERT INTO foods_fts (rowid, name, brand, category, name_fr, name_de, name_it, name_en, extra)
    SELECT id, name, brand, category, name_fr, name_de, name_it, name_en, extra FROM foods_fts_source WHERE id = new.id;
END;
CREATE TRIGGER foods_fts_ad AFTER DELETE ON foods BEGIN
  DELETE FROM foods_fts WHERE rowid = old.id;
END;
CREATE TRIGGER foods_fts_au AFTER UPDATE OF name, brand, category, i18n ON foods BEGIN
  DELETE FROM foods_fts WHERE rowid = old.id;
  INSERT INTO foods_fts (rowid, name, brand, category, name_fr, name_de, name_it, name_en, extra)
    SELECT id, name, brand, category, name_fr, name_de, name_it, name_en, extra FROM foods_fts_source WHERE id = new.id;
END;

-- Nouvel import de la base suisse au prochain démarrage (plats composés et portions documentées).
DELETE FROM meta WHERE key = 'swiss_foods_version';

-- ───────────── Copie de repas : entrée d'origine (copie idempotente) ─────────────
-- Identifiant de l'entrée copiée (sans clé étrangère : l'origine peut être supprimée ensuite). Une copie n'est pas
-- refaite si le repas cible contient déjà une entrée `copy_of` = cette origine.
ALTER TABLE diary_entries ADD COLUMN copy_of INTEGER;
CREATE INDEX idx_diary_copy_of ON diary_entries(user_id, date, meal, copy_of) WHERE copy_of IS NOT NULL;

-- ───────────── Bilan hebdomadaire : notification du lundi (désactivée par défaut) ─────────────
CREATE TABLE review_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  push_enabled INTEGER NOT NULL DEFAULT 0 CHECK (push_enabled IN (0, 1)),
  push_time TEXT NOT NULL DEFAULT '08:30' CHECK (length(push_time) = 5),
  last_sent_on TEXT,                          -- date locale (lundi) du dernier envoi
  updated_at TEXT NOT NULL
);

-- ───────────── Jeûne intermittent ─────────────
CREATE TABLE fasts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,                    -- UUID généré par l'appareil (démarrage hors ligne, idempotence)
  started_at TEXT NOT NULL,                   -- ISO 8601 UTC
  ended_at TEXT,                              -- NULL : jeûne en cours
  target_minutes INTEGER NOT NULL CHECK (target_minutes BETWEEN 60 AND 4320),
  preset TEXT NOT NULL CHECK (preset IN ('12:12', '14:10', '16:8', '18:6', 'custom')),
  notify INTEGER NOT NULL DEFAULT 0 CHECK (notify IN (0, 1)),
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, client_id)
);
CREATE INDEX idx_fasts_user ON fasts(user_id, started_at);
-- Un seul jeûne en cours par utilisateur.
CREATE UNIQUE INDEX idx_fasts_active ON fasts(user_id) WHERE ended_at IS NULL;

-- Préférence : fonction jeûne affichée (masquée par défaut).
ALTER TABLE user_preferences ADD COLUMN fasting INTEGER NOT NULL DEFAULT 0 CHECK (fasting IN (0, 1));

-- ───────────── Mémoire des corrections de l'analyse photo ─────────────
-- Par utilisateur : libellé proposé par l'IA (normalisé) → aliment choisi et/ou facteur de quantité moyen.
CREATE TABLE photo_corrections (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label_key TEXT NOT NULL,                    -- libellé IA replié (minuscules, sans accents ni ponctuation)
  label TEXT NOT NULL,                        -- libellé IA tel que proposé
  food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
  food_name TEXT,                             -- NULL : quantité seulement (pas de remplacement)
  per100 TEXT,                                -- JSON : nutriments pour 100 g de l'aliment choisi (instantané)
  quantity_factor REAL NOT NULL DEFAULT 1 CHECK (quantity_factor BETWEEN 0.25 AND 4),
  uses INTEGER NOT NULL DEFAULT 1,
  applied_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, label_key)
);
CREATE INDEX idx_photo_corrections_user ON photo_corrections(user_id, updated_at);
