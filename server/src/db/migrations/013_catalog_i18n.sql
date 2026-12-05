-- 013 — catalogue multilingue (phase 14, docs/LANCEMENT_PUBLIC.md).
--
-- Aliments : `foods.i18n` (JSON, NULL possible) porte les noms, catégories et synonymes par langue :
--   {"fr": {"name": "Pomme, crue", "category": "Fruits frais", "synonyms": "…"}, "de": {"name": "Apfel, roh", …}, …}
-- Base suisse (OSAV, 4 langues officielles) et Open Food Facts (`product_name_<langue>`). `foods.name` reste le nom
-- de référence (français pour la base suisse, `product_name` pour OFF, nom saisi pour un aliment personnel) et sert
-- de repli quand la langue de l'utilisateur manque.
--
-- Index plein texte des aliments recréé : table « contentless » (contentless_delete) alimentée par déclencheurs, qui
-- indexe le nom de référence, la marque, les catégories de toutes les langues, le nom dans chaque langue et une
-- colonne `extra` (synonymes de toutes les langues + translittérations ß→ss, ä→ae, ö→oe, ü→ue, œ→oe, æ→ae). Le
-- tokenizer retire les accents (ä→a, é→e) ; la requête est repliée de la même façon (services/foods.ts, `ftsQuery`).
--
-- Exercices : noms allemands et italiens (`name_de`, `name_it`) ; index `exercises_fts` recréé avec les quatre
-- langues (reconstruit par l'application : `rebuildExerciseIndex`, appelé ici indirectement par l'import des
-- exercices, dont l'empreinte change avec les nouveaux fichiers de noms). Les lignes existantes sont réindexées
-- tout de suite ci-dessous (noms fr/en) pour que la recherche reste disponible avant l'import.

ALTER TABLE foods ADD COLUMN i18n TEXT;

DROP TRIGGER IF EXISTS foods_fts_ai;
DROP TRIGGER IF EXISTS foods_fts_ad;
DROP TRIGGER IF EXISTS foods_fts_au;
DROP TABLE IF EXISTS foods_fts;

CREATE VIRTUAL TABLE foods_fts USING fts5(
  name, brand, category, name_fr, name_de, name_it, name_en, extra,
  content = '',
  contentless_delete = 1,
  tokenize = 'unicode61 remove_diacritics 2'
);

-- Vue de calcul des textes indexés (une seule définition, réutilisée par les déclencheurs et le remplissage).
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

INSERT INTO foods_fts (rowid, name, brand, category, name_fr, name_de, name_it, name_en, extra)
  SELECT id, name, brand, category, name_fr, name_de, name_it, name_en, extra FROM foods_fts_source;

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

-- ───────────── Exercices ─────────────

ALTER TABLE exercises ADD COLUMN name_de TEXT;
ALTER TABLE exercises ADD COLUMN name_it TEXT;

DROP TABLE IF EXISTS exercises_fts;
CREATE VIRTUAL TABLE exercises_fts USING fts5(
  exercise_id UNINDEXED,
  name_fr, name_en, name_de, name_it, muscles, extra,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
INSERT INTO exercises_fts (exercise_id, name_fr, name_en, name_de, name_it, muscles, extra)
  SELECT id, coalesce(name_fr, ''), name_en, '', '', '', '' FROM exercises;

-- Nouvel import de la base suisse (noms dans les quatre langues) et des exercices au prochain démarrage.
DELETE FROM meta WHERE key IN ('swiss_foods_version', 'exercises_version');
