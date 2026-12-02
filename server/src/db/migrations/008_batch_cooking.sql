-- Phase 9 : batch cooking à partir de vraies recettes (docs/BATCH_COOKING.md), sans IA.
-- Tables personnelles : user_id NOT NULL + ON DELETE CASCADE (suppression de compte), filtrage systématique.
-- Caches partagés (contenu public des sites autorisés) : sans user_id.

-- ───────────── Noms de repas suisses (2026-12-02) ─────────────
-- Rappels par défaut non modifiés : « Déjeuner » 12:30 → « Dîner », « Dîner » 19:30 → « Souper ».
-- Ordre important : le souper d'abord (sinon le nouveau « Dîner » de midi serait renommé à son tour).
UPDATE reminders SET label = 'Souper' WHERE kind = 'meal' AND label = 'Dîner' AND time = '19:30';
UPDATE reminders SET label = 'Dîner' WHERE kind = 'meal' AND label = 'Déjeuner' AND time = '12:30';

-- ───────────── Bibliothèque de recettes (par utilisateur) ─────────────
CREATE TABLE batch_library (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  origin TEXT NOT NULL CHECK (origin IN ('import', 'search')), -- import par lien (visible dans la bibliothèque) ou recherche
  meal_group TEXT CHECK (meal_group IS NULL OR meal_group IN ('breakfast', 'main', 'snack')),
  title TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_site TEXT NOT NULL,
  image_source_url TEXT, -- URL externe (jamais exposée) : servie par /api/batch/image/:id
  servings_original REAL,
  prep_minutes INTEGER,
  cook_minutes INTEGER,
  total_minutes INTEGER,
  ingredients TEXT NOT NULL DEFAULT '[]', -- BatchIngredient[] + nom nettoyé
  steps TEXT NOT NULL DEFAULT '[]',
  appliances TEXT NOT NULL DEFAULT '[]',
  diet_flags TEXT NOT NULL DEFAULT '[]',
  per100 TEXT NOT NULL,
  total_g REAL NOT NULL DEFAULT 0, -- poids cru connu (g) pour la recette d'origine
  site_nutrition_kcal REAL,
  nutrition_coverage REAL NOT NULL DEFAULT 0,
  recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL, -- copie dans « Mes recettes »
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, source_url)
);
CREATE INDEX idx_batch_library_user ON batch_library(user_id, origin);

-- ───────────── Plans ─────────────
CREATE TABLE batch_plans (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'searching', 'fetching', 'computing', 'done', 'failed')),
  progress INTEGER NOT NULL DEFAULT 0,
  message TEXT,
  request TEXT NOT NULL,        -- BatchPlanRequest (validé)
  seed INTEGER NOT NULL,        -- graine du générateur pseudo-aléatoire (reproductible)
  targets_per_meal TEXT NOT NULL DEFAULT '{}',
  warnings TEXT NOT NULL DEFAULT '[]',
  sources_used TEXT NOT NULL DEFAULT '[]',
  session_steps TEXT NOT NULL DEFAULT '[]',
  candidates TEXT NOT NULL DEFAULT '[]', -- réserve de recettes classées (remplacement sans nouvelle recherche)
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_batch_plans_user ON batch_plans(user_id, created_at);
CREATE INDEX idx_batch_plans_status ON batch_plans(status);

CREATE TABLE batch_plan_recipes (
  plan_id INTEGER NOT NULL REFERENCES batch_plans(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  batch_recipe_id INTEGER NOT NULL REFERENCES batch_library(id) ON DELETE CASCADE,
  meal_group TEXT NOT NULL CHECK (meal_group IN ('breakfast', 'main', 'snack')),
  position INTEGER NOT NULL,
  scale REAL NOT NULL DEFAULT 1, -- facteur appliqué aux quantités de la recette d'origine
  PRIMARY KEY (plan_id, batch_recipe_id)
);
CREATE INDEX idx_batch_plan_recipes_user ON batch_plan_recipes(user_id);

CREATE TABLE batch_slots (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan_id INTEGER NOT NULL REFERENCES batch_plans(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('breakfast', 'lunch', 'dinner', 'snack')),
  batch_recipe_id INTEGER NOT NULL REFERENCES batch_library(id) ON DELETE CASCADE,
  portion_g REAL NOT NULL,
  nutrition TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'logged', 'skipped')),
  logged_entry_id INTEGER REFERENCES diary_entries(id) ON DELETE SET NULL
);
CREATE INDEX idx_batch_slots_user_date ON batch_slots(user_id, date);
CREATE INDEX idx_batch_slots_plan ON batch_slots(plan_id);

CREATE TABLE batch_shopping (
  plan_id INTEGER NOT NULL REFERENCES batch_plans(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  quantity REAL,
  unit TEXT,
  aisle TEXT NOT NULL,
  checked INTEGER NOT NULL DEFAULT 0,
  from_recipes TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (plan_id, key)
);
CREATE INDEX idx_batch_shopping_user ON batch_shopping(user_id);

-- Générations (plans et remplacements) : limite BATCH_DAILY_LIMIT.
CREATE TABLE batch_usage (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('plan', 'replace')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_batch_usage_user ON batch_usage(user_id, created_at);

-- « Ma cuisine » : appareils et ordre des rayons.
CREATE TABLE kitchen_settings (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  appliances TEXT NOT NULL,
  aisle_order TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ───────────── Caches partagés (contenu public) ─────────────
-- Recette extraite d'une page (7 jours) : JSON normalisé (texte brut) ou absence de recette.
CREATE TABLE recipe_page_cache (
  url TEXT PRIMARY KEY,
  final_url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ok', 'no_recipe')),
  data TEXT,
  fetched_at TEXT NOT NULL
);
-- Liens de recettes d'une page de recherche (24 heures).
CREATE TABLE recipe_search_cache (
  site TEXT NOT NULL,
  query TEXT NOT NULL,
  urls TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (site, query)
);
-- Images des recettes (fichiers dans DATA_DIR/recipe-images/).
CREATE TABLE recipe_image_cache (
  url TEXT PRIMARY KEY,
  file TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  fetched_at TEXT NOT NULL
);
-- robots.txt par hôte (24 heures).
CREATE TABLE robots_cache (
  host TEXT PRIMARY KEY,
  status INTEGER NOT NULL,
  body TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
