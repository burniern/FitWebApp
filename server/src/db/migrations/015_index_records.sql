-- Phase 16 (tests de charge, docs/PERFORMANCE.md) : index couvrant des séries par utilisateur et exercice.
-- Le calcul des records (fin ou modification d'une séance terminée) et la progression par exercice lisent toutes les
-- séries faites d'un exercice : avec reps, charge et échauffement dans l'index, SQLite ne lit plus la table
-- (-25 % sur cette requête pour 160 séances). Il remplace l'index (user_id, exercise_id), dont il est un préfixe.
CREATE INDEX idx_workout_sets_user_exercise_stats
  ON workout_sets(user_id, exercise_id, done, workout_id, reps, weight_kg, is_warmup);
DROP INDEX IF EXISTS idx_workout_sets_user_exercise;
