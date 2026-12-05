-- 014 — dons et reconnaissance automatique (phase 15, docs/DONS.md).
--
-- `donations` : un don (Stripe par webhook, TWINT / PayPal / autre saisis par le super admin). Le statut « Soutien »
-- est CALCULÉ à partir des dons `completed` du compte : fin = max(COALESCE(valid_until, donated_at + N mois)), N étant
-- le réglage `supporter_months` (défaut SUPPORTER_MONTHS = 3). `users.supporter_until` n'est plus qu'un cache de ce
-- calcul, rafraîchi à chaque changement (services/donations.ts, `refreshSupporter`) : les lectures existantes
-- (quotas IA, statistiques, filtres) restent inchangées.
--
-- Confidentialité : ni donnée de carte, ni adresse e-mail, ni identifiant client Stripe. Seuls l'identifiant de la
-- session (idempotence) et celui du paiement (remboursements) sont conservés.
-- Suppression d'un compte : ses dons sont conservés pour les totaux, anonymisés (user_id NULL, account_deleted = 1).

CREATE TABLE donations (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  account_deleted INTEGER NOT NULL DEFAULT 0 CHECK (account_deleted IN (0, 1)),
  source TEXT NOT NULL CHECK (source IN ('stripe', 'manual', 'twint', 'paypal')),
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents >= 0),
  currency TEXT NOT NULL DEFAULT 'CHF' CHECK (length(currency) = 3),
  external_ref TEXT CHECK (external_ref IS NULL OR length(external_ref) <= 255),
  payment_ref TEXT CHECK (payment_ref IS NULL OR length(payment_ref) <= 255),
  donated_at TEXT NOT NULL,
  valid_until TEXT,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('completed', 'refunded', 'cancelled')),
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
-- Idempotence : une session Stripe (ou une référence saisie) n'est enregistrée qu'une fois par source.
CREATE UNIQUE INDEX donations_source_ref ON donations (source, external_ref) WHERE external_ref IS NOT NULL;
CREATE INDEX donations_user ON donations (user_id, status);
CREATE INDEX donations_date ON donations (donated_at);
CREATE INDEX donations_payment_ref ON donations (payment_ref) WHERE payment_ref IS NOT NULL;

-- Compte supprimé : le don devient anonyme mais reste distinct d'un don « à rattacher ».
CREATE TRIGGER donations_account_deleted BEFORE DELETE ON users
BEGIN
  UPDATE donations SET account_deleted = 1 WHERE user_id = OLD.id;
END;

-- Références opaques des liens Stripe (`client_reference_id`) : seul le SHA-256 du jeton est stocké, avec le compte
-- et l'expiration (24 h). Jamais l'identifiant du compte dans le lien.
CREATE TABLE donation_refs (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX donation_refs_user ON donation_refs (user_id, created_at);

-- Événements Stripe déjà traités (idempotence par identifiant d'événement, purge après 90 jours).
CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY CHECK (length(id) <= 255),
  type TEXT NOT NULL,
  received_at TEXT NOT NULL
);

-- Reprise de l'existant : chaque statut « Soutien » attribué à la main devient un don `manual` sans montant, dont la
-- fin est exactement l'ancienne date (`valid_until`) : aucune perte, aucun allongement.
INSERT INTO donations (user_id, source, amount_cents, currency, external_ref, donated_at, valid_until, status, created_by, created_at, updated_at)
SELECT id, 'manual', NULL, 'CHF', 'legacy-' || id,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), supporter_until, 'completed', NULL,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM users WHERE supporter_until IS NOT NULL;
