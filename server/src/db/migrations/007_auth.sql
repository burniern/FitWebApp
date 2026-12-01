-- 007 — authentification complète (docs/SECURITE.md §2 à §4) : passkeys, TOTP, codes de secours, invitations,
-- réinitialisations, défis WebAuthn, tickets TOTP, limitation persistée des échecs, journal d'audit.
-- Aucun secret en clair : jetons et codes hachés (SHA-256 / HMAC), secrets TOTP chiffrés (AES-256-GCM).

-- ───────────── Utilisateurs : compléments ─────────────

-- Secret TOTP en cours de configuration (chiffré), validé par POST /api/account/totp/enable.
ALTER TABLE users ADD COLUMN totp_pending_enc TEXT;
ALTER TABLE users ADD COLUMN totp_pending_at TEXT;
-- Identifiant WebAuthn de l'utilisateur (« user handle », aléatoire, base64url), créé au premier enregistrement.
ALTER TABLE users ADD COLUMN webauthn_user_id TEXT;
CREATE UNIQUE INDEX idx_users_webauthn_user_id ON users(webauthn_user_id) WHERE webauthn_user_id IS NOT NULL;

-- ───────────── Passkeys ─────────────

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,                 -- identifiant de credential (base64url)
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key BLOB NOT NULL,            -- clé publique COSE
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '[]',
  device_type TEXT NOT NULL DEFAULT 'singleDevice', -- singleDevice | multiDevice
  backed_up INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX idx_passkeys_user ON passkeys(user_id);

-- ───────────── Codes de secours (HMAC-SHA-256 avec poivre dérivé de APP_ENCRYPTION_KEY) ─────────────

CREATE TABLE recovery_codes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  UNIQUE (user_id, code_hash)
);

-- ───────────── Invitations (jeton haché, usage unique) ─────────────

CREATE TABLE invitations (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'user')),
  suggested_name TEXT,
  access_email TEXT,
  claims_user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, -- amorçage : compte existant à réclamer
  bootstrap INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  revoked_at TEXT
);
CREATE INDEX idx_invitations_created ON invitations(created_at);

-- ───────────── Liens de réinitialisation (créés par un admin, usage unique, 24 h) ─────────────

CREATE TABLE reset_tokens (
  id INTEGER PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  remove_2fa INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX idx_reset_tokens_user ON reset_tokens(user_id);

-- ───────────── Défis WebAuthn (5 min, usage unique) ─────────────

CREATE TABLE webauthn_challenges (
  id TEXT PRIMARY KEY,                 -- sha256 (hex) de l'identifiant de flux remis au client
  purpose TEXT NOT NULL CHECK (purpose IN ('login', 'register', 'reauth')),
  challenge TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE, -- NULL pour la connexion découvrable
  session_id TEXT,                     -- session qui a demandé le défi (enregistrement, réauthentification)
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_webauthn_challenges_expires ON webauthn_challenges(expires_at);

-- ───────────── Tickets intermédiaires (mot de passe validé, code TOTP attendu : 5 min, liés à l'IP) ─────────────

CREATE TABLE login_tickets (
  id TEXT PRIMARY KEY,                 -- sha256 (hex) du ticket
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_login_tickets_expires ON login_tickets(expires_at);

-- ───────────── Limitation des échecs (persistée) ─────────────
-- kind : 'login' (mot de passe, TOTP, réauthentification) | 'token' (invitations, réinitialisations).
-- account : nom d'utilisateur saisi (normalisé), NULL une fois la limitation par compte levée (connexion réussie).

CREATE TABLE auth_failures (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  ip TEXT NOT NULL,
  account TEXT,
  at TEXT NOT NULL
);
CREATE INDEX idx_auth_failures_ip ON auth_failures(kind, ip, at);
CREATE INDEX idx_auth_failures_account ON auth_failures(kind, account, at) WHERE account IS NOT NULL;
CREATE INDEX idx_auth_failures_at ON auth_failures(kind, at);

-- ───────────── Journal d'audit (rétention 365 jours) ─────────────
-- user_id / actor_id sans clé étrangère : le journal survit à la suppression d'un compte (identifiants
-- anonymisés à la suppression, nom d'utilisateur conservé).

CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY,
  at TEXT NOT NULL,
  event TEXT NOT NULL,
  user_id INTEGER,
  actor_id INTEGER,
  username TEXT,
  ip TEXT,
  details TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX idx_audit_log_at ON audit_log(at);
CREATE INDEX idx_audit_log_user ON audit_log(user_id, id);
CREATE INDEX idx_audit_log_event ON audit_log(event, id);

-- Secret de session historique (inutilisé : jetons opaques hachés).
DELETE FROM meta WHERE key = 'session_secret';
