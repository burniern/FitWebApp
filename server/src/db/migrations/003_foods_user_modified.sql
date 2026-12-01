-- 003 — aliments Open Food Facts corrigés par l'utilisateur : ne plus les écraser lors d'un rafraîchissement du cache.
ALTER TABLE foods ADD COLUMN user_modified INTEGER NOT NULL DEFAULT 0;
-- Recherche des aliments récents / par source.
CREATE INDEX idx_foods_source ON foods(source);
