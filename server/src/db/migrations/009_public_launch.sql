-- migrate: foreign_keys = off
-- Phase 10 : lancement public (docs/LANCEMENT_PUBLIC.md) — inscription libre, e-mails, consentement, rôle
-- superadmin, statut donateur, réglages de la plateforme, quotas IA par statut, batch cooking sans copie d'images.

-- ───────────── Utilisateurs : rôle superadmin + nouvelles colonnes ─────────────
-- La contrainte CHECK du rôle impose de recréer la table (procédure de SQLite, clés étrangères désactivées :
-- les tables qui référencent « users » retrouvent la nouvelle table par son nom).
CREATE TABLE users_new (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(username) BETWEEN 3 AND 32),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('superadmin', 'admin', 'user')),
  password_hash TEXT,
  totp_secret_enc TEXT,
  totp_last_step INTEGER,
  access_email TEXT,
  ai_daily_limit INTEGER CHECK (ai_daily_limit IS NULL OR ai_daily_limit >= 0),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'disabled')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT,
  totp_pending_enc TEXT,
  totp_pending_at TEXT,
  webauthn_user_id TEXT,
  -- Phase 10
  email TEXT CHECK (email IS NULL OR length(email) BETWEEN 3 AND 254), -- normalisée (minuscules, sans espaces)
  email_canonical TEXT,          -- forme canonique (sans « +étiquette », points retirés chez Gmail) : unicité
  email_verified_at TEXT,
  birth_year INTEGER CHECK (birth_year IS NULL OR birth_year BETWEEN 1900 AND 2100),
  locale TEXT CHECK (locale IS NULL OR length(locale) BETWEEN 2 AND 16),
  consent_version TEXT,          -- version des CGU / confidentialité acceptée (LEGAL_VERSION)
  consent_at TEXT,
  health_consent_at TEXT,        -- consentement exprès au traitement des données de santé
  supporter_until TEXT           -- statut « Soutien » (remerciement discrétionnaire), null si aucun
);
INSERT INTO users_new (id, username, display_name, role, password_hash, totp_secret_enc, totp_last_step, access_email,
  ai_daily_limit, status, created_at, updated_at, last_login_at, totp_pending_enc, totp_pending_at, webauthn_user_id)
SELECT id, username, display_name, role, password_hash, totp_secret_enc, totp_last_step, access_email,
  ai_daily_limit, status, created_at, updated_at, last_login_at, totp_pending_enc, totp_pending_at, webauthn_user_id
FROM users;
DROP TABLE users;
ALTER TABLE users_new RENAME TO users;
CREATE UNIQUE INDEX idx_users_webauthn_user_id ON users(webauthn_user_id) WHERE webauthn_user_id IS NOT NULL;
CREATE UNIQUE INDEX idx_users_email_canonical ON users(email_canonical) WHERE email_canonical IS NOT NULL;
CREATE INDEX idx_users_created ON users(created_at);

-- Promotion : le premier administrateur actif (à défaut, le premier administrateur) devient super admin.
UPDATE users SET role = 'superadmin'
 WHERE id = COALESCE(
   (SELECT id FROM users WHERE role = 'admin' AND status = 'active' ORDER BY id LIMIT 1),
   (SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1));

-- 2FA facultative pour les « user » : leurs sessions restreintes ouvertes par mot de passe deviennent pleines
-- (les admins sans 2FA restent restreints : recalcul à chaque requête).
UPDATE auth_sessions SET restricted = 0
 WHERE restricted = 1 AND user_id IN (SELECT id FROM users WHERE role = 'user' AND password_hash IS NOT NULL);
UPDATE users SET status = 'active' WHERE status = 'pending' AND role = 'user' AND password_hash IS NOT NULL;

-- ───────────── Jetons envoyés par e-mail ─────────────
-- Vérification d'adresse, réinitialisation du mot de passe, changement d'adresse : seul le SHA-256 du jeton est
-- conservé ; usage unique ; expiration.
CREATE TABLE email_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset', 'email_change')),
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,           -- adresse à laquelle le lien a été envoyé
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL, -- super admin (lien de réinitialisation envoyé)
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_email_tokens_user ON email_tokens(user_id, purpose, created_at);

-- ───────────── Codes d'invitation (inscription « sur invitation uniquement ») ─────────────
CREATE TABLE invite_codes (
  id INTEGER PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE, -- HMAC-SHA-256 (clé dérivée de APP_ENCRYPTION_KEY)
  uses_total INTEGER NOT NULL CHECK (uses_total BETWEEN 1 AND 1000),
  uses_left INTEGER NOT NULL CHECK (uses_left >= 0),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);

-- ───────────── Réglages de la plateforme (super admin) ─────────────
CREATE TABLE platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,            -- JSON
  updated_at TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- ───────────── Limitation des inscriptions et des demandes par e-mail ─────────────
CREATE TABLE signup_attempts (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('signup', 'forgot', 'resend')),
  ip_prefix TEXT NOT NULL,        -- IPv4 complète ou préfixe /64 en IPv6
  created_at TEXT NOT NULL
);
CREATE INDEX idx_signup_attempts ON signup_attempts(kind, ip_prefix, created_at);

-- Journal minimal des e-mails envoyés (statistiques agrégées ; aucune adresse ni contenu).
CREATE TABLE email_log (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ok INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_email_log_created ON email_log(created_at);

-- ───────────── Journal IA : conservé après la suppression d'un compte (budget global) ─────────────
CREATE TABLE ai_usage_new (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
INSERT INTO ai_usage_new (id, user_id, kind, model, input_tokens, output_tokens, created_at)
SELECT id, user_id, kind, model, input_tokens, output_tokens, created_at FROM ai_usage;
DROP TABLE ai_usage;
ALTER TABLE ai_usage_new RENAME TO ai_usage;
CREATE INDEX idx_ai_usage_user_created ON ai_usage(user_id, created_at);
CREATE INDEX idx_ai_usage_created ON ai_usage(created_at);

-- ───────────── Batch cooking : plus de copie des photos ─────────────
-- Les photos sont chargées depuis le site d'origine (CSP img-src) : cache d'images et proxy supprimés.
DROP TABLE recipe_image_cache;
