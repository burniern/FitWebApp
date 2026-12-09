-- 020 — phase 20 (Entraînement +) : supersets et circuits, programmes à la maison sans matériel.
-- Voir docs/ENTRAINEMENT.md et docs/DECISIONS.md (2026-12-09). Numéro 019 inutilisé ; 021 et suivants réservés à la phase 21.
-- Échauffement calculé : colonne existante `workout_sets.is_warmup` (exclue des volumes et records).
-- Records au poids du corps : calculés à la lecture à partir des séries (aucune colonne).

-- ───────────── Supersets / circuits ─────────────
-- Groupes d'une séance : JSON ExerciseGroup[] ([{"key":"A","kind":"superset","rounds":3,"rest_s":90}]) ou NULL.
ALTER TABLE workouts ADD COLUMN groups TEXT;
-- Groupe de la série (lettre majuscule, présente dans workouts.groups), NULL hors groupe.
ALTER TABLE workout_sets ADD COLUMN group_key TEXT CHECK (group_key IS NULL OR (length(group_key) = 1 AND group_key GLOB '[A-Z]'));
-- Groupes d'un modèle (les membres portent `group` dans `exercises`). Les jours de programme portent leurs groupes
-- dans le JSON `programs.days` (aucune colonne).
ALTER TABLE workout_templates ADD COLUMN groups TEXT NOT NULL DEFAULT '[]';

-- ───────────── Programmes à la maison ─────────────
-- 1 : programme sans matériel (poids du corps), groupe « À la maison » ; conservé par la duplication.
ALTER TABLE programs ADD COLUMN home INTEGER NOT NULL DEFAULT 0 CHECK (home IN (0, 1));

-- Import des nouveaux exercices maison (poids du corps, étirements) et des programmes au prochain démarrage.
DELETE FROM meta WHERE key = 'house_exercises_version';
