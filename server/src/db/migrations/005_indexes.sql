-- 005 — index composites pour les requêtes fréquentes (vérifiés avec EXPLAIN QUERY PLAN).
-- Historique des séances (`status = 'done' ORDER BY started_at DESC`), séance active, semaine du tableau
-- de bord : l'index (status, started_at) évite le tri temporaire et la pagination reste en temps constant.
CREATE INDEX idx_workouts_status_started ON workouts(status, started_at);
DROP INDEX IF EXISTS idx_workouts_status;
-- Journal du jour et eau : tri par heure de saisie directement depuis l'index.
CREATE INDEX idx_water_entries_date_created ON water_entries(date, created_at);
DROP INDEX IF EXISTS idx_water_entries_date;
