-- 022 — phase 22 (Social et accessibilité, docs/SOCIAL.md) : profil social (pseudo), amis, demandes, blocages,
-- groupes, défis, partage en lecture seule avec un coach / un proche (journal des consultations), limitation de
-- débit des actions sociales, liste de courses manuelle, préférences (badges, saisie vocale, visite guidée).
-- Numéro 021 réservé à la phase 21. Valeurs validées par zod côté serveur ; les CHECK ne sont qu'un filet de sécurité.
-- Aucun identifiant interne de compte n'est exposé : `social_profiles.public_id` (128 bits aléatoires) désigne un
-- autre utilisateur dans l'API.

-- ───────────── Profil social ─────────────
-- Ligne créée à la première consultation du profil social ; `pseudo` NULL tant qu'il n'est pas choisi (invisible de
-- tous). `pseudo_canonical` (minuscules) porte l'unicité et la recherche exacte.
CREATE TABLE social_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  public_id TEXT NOT NULL UNIQUE CHECK (length(public_id) = 22),
  pseudo TEXT CHECK (pseudo IS NULL OR length(pseudo) BETWEEN 3 AND 24),
  pseudo_canonical TEXT UNIQUE CHECK ((pseudo IS NULL) = (pseudo_canonical IS NULL)),
  discoverable INTEGER NOT NULL DEFAULT 1 CHECK (discoverable IN (0, 1)),
  show_workouts INTEGER NOT NULL DEFAULT 1 CHECK (show_workouts IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ───────────── Demandes d'ami ─────────────
-- status : 'pending' (visible du destinataire), 'declined' (refusée : l'expéditeur la voit toujours « en attente »,
-- aucun renvoi pendant 30 jours), 'muted' (envoyée par un compte bloqué par le destinataire : jamais délivrée).
-- `hidden_from_sender` : demande refusée / ignorée annulée par l'expéditeur (conservée pour empêcher le renvoi).
CREATE TABLE friend_requests (
  id INTEGER PRIMARY KEY,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'declined', 'muted')),
  hidden_from_sender INTEGER NOT NULL DEFAULT 0 CHECK (hidden_from_sender IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (from_id, to_id),
  CHECK (from_id <> to_id)
);
CREATE INDEX idx_friend_requests_to ON friend_requests(to_id, status);

-- Amitié symétrique : une ligne par paire (user_a < user_b).
CREATE TABLE friendships (
  user_a INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX idx_friendships_b ON friendships(user_b);

-- Blocages : `user_id` a bloqué `blocked_id`.
CREATE TABLE blocks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, blocked_id),
  CHECK (user_id <> blocked_id)
);
CREATE INDEX idx_blocks_blocked ON blocks(blocked_id);

-- ───────────── Groupes ─────────────
CREATE TABLE social_groups (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 40),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE group_members (
  group_id INTEGER NOT NULL REFERENCES social_groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TEXT NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE INDEX idx_group_members_user ON group_members(user_id);
CREATE TABLE group_invites (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES social_groups(id) ON DELETE CASCADE,
  from_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  UNIQUE (group_id, to_id)
);
CREATE INDEX idx_group_invites_to ON group_invites(to_id);

-- ───────────── Défis ─────────────
-- Mesures d'activité seulement (jamais le poids ni une donnée de santé) ; valeurs calculées à la lecture.
CREATE TABLE challenges (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES social_groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 60),
  metric TEXT NOT NULL CHECK (metric IN ('workouts', 'cardio_minutes', 'logged_days', 'active_days')),
  target INTEGER CHECK (target IS NULL OR target BETWEEN 1 AND 20000),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL CHECK (end_date >= start_date),
  leaderboard INTEGER NOT NULL DEFAULT 1 CHECK (leaderboard IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_challenges_group ON challenges(group_id) WHERE group_id IS NOT NULL;
CREATE TABLE challenge_participants (
  challenge_id INTEGER NOT NULL REFERENCES challenges(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('invited', 'joined')),
  invited_at TEXT NOT NULL,
  joined_at TEXT,
  PRIMARY KEY (challenge_id, user_id)
);
CREATE INDEX idx_challenge_participants_user ON challenge_participants(user_id);

-- ───────────── Partage avec un coach / un proche ─────────────
-- Compte à compte (entre amis), lecture seule, catégories choisies (JSON ShareCategory[]), révocable, expiration
-- facultative (`expires_on` : dernier jour inclus). Statut « expiré » calculé à la lecture.
CREATE TABLE shares (
  id INTEGER PRIMARY KEY,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  viewer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  categories TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'revoked', 'declined', 'ended')),
  expires_on TEXT,
  created_at TEXT NOT NULL,
  accepted_at TEXT,
  ended_at TEXT,
  CHECK (owner_id <> viewer_id)
);
CREATE INDEX idx_shares_owner ON shares(owner_id);
CREATE INDEX idx_shares_viewer ON shares(viewer_id);
-- Journal des consultations (visible du propriétaire seulement, jamais du super admin).
CREATE TABLE share_views (
  id INTEGER PRIMARY KEY,
  share_id INTEGER NOT NULL REFERENCES shares(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('training', 'nutrition', 'weight', 'measurements'))
);
CREATE INDEX idx_share_views_share ON share_views(share_id, at);

-- ───────────── Limitation de débit des actions sociales (recherche, demandes, invitations, partages) ─────────────
CREATE TABLE social_rate (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_social_rate ON social_rate(user_id, kind, at);

-- ───────────── Suppression d'un compte : les groupes et défis survivent à leur propriétaire ─────────────
-- La propriété passe au membre (participant) le plus ancien ; un groupe / défi sans autre membre est supprimé par
-- la cascade sur owner_id.
CREATE TRIGGER social_owner_transfer BEFORE DELETE ON users
BEGIN
  UPDATE social_groups SET owner_id = (
      SELECT m.user_id FROM group_members m
       WHERE m.group_id = social_groups.id AND m.user_id <> OLD.id ORDER BY m.joined_at, m.user_id LIMIT 1),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
   WHERE owner_id = OLD.id
     AND EXISTS (SELECT 1 FROM group_members m WHERE m.group_id = social_groups.id AND m.user_id <> OLD.id);
  UPDATE challenges SET owner_id = (
      SELECT p.user_id FROM challenge_participants p
       WHERE p.challenge_id = challenges.id AND p.user_id <> OLD.id AND p.state = 'joined'
       ORDER BY p.joined_at, p.user_id LIMIT 1)
   WHERE owner_id = OLD.id
     AND EXISTS (SELECT 1 FROM challenge_participants p
                  WHERE p.challenge_id = challenges.id AND p.user_id <> OLD.id AND p.state = 'joined');
END;

-- ───────────── Liste de courses manuelle ─────────────
CREATE TABLE shopping_items (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  quantity REAL CHECK (quantity IS NULL OR (quantity > 0 AND quantity <= 100000)),
  unit TEXT CHECK (unit IS NULL OR unit IN ('g', 'kg', 'ml', 'l', 'piece')),
  checked INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_shopping_items_user ON shopping_items(user_id, position);

-- ───────────── Préférences ─────────────
ALTER TABLE user_preferences ADD COLUMN badges INTEGER NOT NULL DEFAULT 1 CHECK (badges IN (0, 1));
ALTER TABLE user_preferences ADD COLUMN voice_input INTEGER NOT NULL DEFAULT 0 CHECK (voice_input IN (0, 1));
-- Visite guidée : proposée aux nouveaux comptes seulement (les comptes existants la retrouvent dans le Profil).
ALTER TABLE user_preferences ADD COLUMN tour_done INTEGER NOT NULL DEFAULT 0 CHECK (tour_done IN (0, 1));
UPDATE user_preferences SET tour_done = 1;
-- Comptes sans ligne de préférences (valeurs par défaut) : ligne créée, visite guidée considérée comme vue.
INSERT INTO user_preferences (user_id, updated_at, tour_done)
SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 1 FROM users WHERE id NOT IN (SELECT user_id FROM user_preferences);
