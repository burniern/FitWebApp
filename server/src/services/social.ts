/**
 * Social (phase 22, docs/SOCIAL.md, docs/SECURITE.md §6) : profil (pseudo), recherche exacte, demandes d'ami,
 * amis, blocages, activité visible entre amis / membres d'un groupe.
 *
 * Règles de confidentialité :
 * - un autre compte n'est désigné que par son pseudo et son `public_id` (jamais `users.id`, le nom d'utilisateur ni
 *   l'adresse e-mail) ;
 * - recherche par pseudo **exact** seulement, limitée en débit ; un pseudo inconnu, non trouvable, bloqué (dans un
 *   sens ou dans l'autre) ou le sien propre donnent **la même réponse** (`result: null`) ;
 * - un compte bloqué ne voit plus rien et ses demandes ne sont jamais délivrées (« muted », sans le lui révéler) ;
 *   une demande refusée reste « en attente » pour l'expéditeur et ne peut pas être renvoyée pendant 30 jours ;
 * - entre amis / membres d'un groupe commun : pseudo, avancement des défis, séances terminées (nom, date, durée)
 *   seulement — jamais poids, repas, mensurations ni charges.
 */
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type {
  CardioActivity,
  Friend,
  FriendRequest,
  FriendsOverview,
  PersonActivity,
  SharedActivity,
  SocialPerson,
  SocialProfile,
  SocialRelation,
  SocialSearchResponse,
} from '../../../shared/types';
import { canonicalPseudo, cleanPseudo, DECLINED_COOLDOWN_DAYS, MAX_FRIENDS, pseudoProblem } from '../../../shared/social';
import { all, get, run, transaction, type Db } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { localDate } from './dates';
import { userTimeZone } from './preferences';
import { consumeSocialRate } from './socialRate';

export const personNotFound = () => notFound('Personne introuvable.');
export const conflict = (message: string) => new AppError(409, 'CONFLICT', message);

/** Identifiant public opaque (128 bits, base64url, 22 caractères). */
export const newPublicId = (): string => randomBytes(16).toString('base64url');

export const publicIdSchema = z
  .string({ error: 'Identifiant invalide.' })
  .regex(/^[A-Za-z0-9_-]{22}$/, 'Identifiant invalide.');
export const publicIdParamSchema = z.object({ publicId: publicIdSchema }).strict();
export const publicIdBodySchema = z.object({ public_id: publicIdSchema }).strict();

interface ProfileRow {
  user_id: number;
  public_id: string;
  pseudo: string | null;
  pseudo_canonical: string | null;
  discoverable: number;
  show_workouts: number;
}

// ───────────── Profil ─────────────

export function profileRow(db: Db, userId: number): ProfileRow | undefined {
  return get<ProfileRow>(db, 'SELECT * FROM social_profiles WHERE user_id = ?', userId);
}

/** Profil social du compte (créé sans pseudo à la première lecture). */
export function ensureProfile(db: Db, userId: number, now: Date): ProfileRow {
  const existing = profileRow(db, userId);
  if (existing) return existing;
  const iso = now.toISOString();
  run(
    db,
    'INSERT OR IGNORE INTO social_profiles (user_id, public_id, created_at, updated_at) VALUES (?, ?, ?, ?)',
    userId,
    newPublicId(),
    iso,
    iso,
  );
  return profileRow(db, userId)!;
}

export const toSocialProfile = (r: ProfileRow): SocialProfile => ({
  pseudo: r.pseudo,
  discoverable: r.discoverable === 1,
  show_workouts: r.show_workouts === 1,
});

export const socialProfileSchema = z
  .object({
    pseudo: z.string({ error: 'Pseudo : texte attendu.' }).max(100, 'Pseudo : 3 à 24 caractères.').optional(),
    discoverable: z.boolean({ error: 'Trouvable : booléen attendu.' }).optional(),
    show_workouts: z.boolean({ error: 'Séances visibles : booléen attendu.' }).optional(),
  })
  .strict();

const PSEUDO_MESSAGES = {
  length: 'Pseudo : 3 à 24 caractères.',
  characters: 'Pseudo : lettres sans accents, chiffres, « _ », « . » ou « - » (pas au début ni à la fin).',
  reserved: 'Ce pseudo est réservé.',
  login: 'Le pseudo doit être différent de votre nom d’utilisateur et de votre adresse e-mail.',
} as const;

/** Met à jour le profil social (pseudo unique, insensible à la casse ; changement limité à 10 par jour). */
export function updateProfile(db: Db, userId: number, input: z.infer<typeof socialProfileSchema>, now: Date): SocialProfile {
  // Un pseudo déjà pris doit consommer le quota (10 par jour) : sinon le 409 de l'unicité deviendrait un oracle
  // d'existence illimité (pseudos non trouvables ou ayant bloqué compris). Le conflit est donc levé après la
  // validation de la transaction, qui enregistre la consommation.
  const result = transaction(db, (): SocialProfile | 'taken' => {
    const row = ensureProfile(db, userId, now);
    let pseudo = row.pseudo;
    let canonical = row.pseudo_canonical;
    if (input.pseudo !== undefined && cleanPseudo(input.pseudo) !== row.pseudo) {
      const account = get<{ username: string; email: string | null }>(db, 'SELECT username, email FROM users WHERE id = ?', userId);
      const problem = pseudoProblem(input.pseudo, account);
      if (problem) throw badRequest(PSEUDO_MESSAGES[problem]);
      pseudo = cleanPseudo(input.pseudo);
      canonical = canonicalPseudo(pseudo);
      if (canonical !== row.pseudo_canonical) {
        consumeSocialRate(db, userId, 'pseudo', now);
        const taken = get(db, 'SELECT 1 FROM social_profiles WHERE pseudo_canonical = ? AND user_id <> ?', canonical, userId);
        if (taken) return 'taken';
      }
    }
    run(
      db,
      `UPDATE social_profiles SET pseudo = ?, pseudo_canonical = ?, discoverable = ?, show_workouts = ?, updated_at = ?
        WHERE user_id = ?`,
      pseudo,
      canonical,
      input.discoverable === undefined ? row.discoverable : input.discoverable ? 1 : 0,
      input.show_workouts === undefined ? row.show_workouts : input.show_workouts ? 1 : 0,
      now.toISOString(),
      userId,
    );
    return toSocialProfile(profileRow(db, userId)!);
  });
  if (result === 'taken') throw conflict('Ce pseudo est déjà pris.');
  return result;
}

/** Pseudo obligatoire pour les actions sociales sortantes (recherche, demandes, groupes, défis, partages). */
export function requirePseudo(db: Db, userId: number): ProfileRow & { pseudo: string } {
  const row = profileRow(db, userId);
  if (!row?.pseudo) throw conflict('Choisissez d’abord un pseudo.');
  return row as ProfileRow & { pseudo: string };
}

// ───────────── Relations ─────────────

/** Compte désigné par son identifiant public (avec un pseudo), ou undefined. */
export function personByPublicId(db: Db, publicId: string): ProfileRow | undefined {
  return get<ProfileRow>(db, 'SELECT * FROM social_profiles WHERE public_id = ? AND pseudo IS NOT NULL', publicId);
}

export const personOf = (r: { public_id: string; pseudo: string | null }): SocialPerson => ({ public_id: r.public_id, pseudo: r.pseudo ?? '' });

const pair = (a: number, b: number): [number, number] => (a < b ? [a, b] : [b, a]);

export function areFriends(db: Db, a: number, b: number): boolean {
  const [x, y] = pair(a, b);
  return get(db, 'SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?', x, y) !== undefined;
}

/** Vrai si l'un des deux comptes a bloqué l'autre. */
export function blockedEither(db: Db, a: number, b: number): boolean {
  return (
    get(db, 'SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)', a, b, b, a) !== undefined
  );
}

/** Vrai si les deux comptes sont membres d'un même groupe. */
export function shareAGroup(db: Db, a: number, b: number): boolean {
  return (
    get(
      db,
      `SELECT 1 FROM group_members m1 JOIN group_members m2 ON m2.group_id = m1.group_id
        WHERE m1.user_id = ? AND m2.user_id = ? LIMIT 1`,
      a,
      b,
    ) !== undefined
  );
}

/** `viewer` peut voir l'activité partagée de `other` : ami ou groupe commun, et aucun blocage. */
export function canSee(db: Db, viewer: number, other: number): boolean {
  if (viewer === other) return true;
  if (blockedEither(db, viewer, other)) return false;
  return areFriends(db, viewer, other) || shareAGroup(db, viewer, other);
}

/** Ami (non bloqué) désigné par son identifiant public, sinon 404 « Personne introuvable ». */
export function friendByPublicId(db: Db, me: number, publicId: string): ProfileRow {
  const p = personByPublicId(db, publicId);
  if (!p || p.user_id === me || !areFriends(db, me, p.user_id) || blockedEither(db, me, p.user_id)) throw personNotFound();
  return p;
}

export function relationOf(db: Db, me: number, other: number): SocialRelation {
  if (areFriends(db, me, other)) return 'friend';
  const out = get<{ status: string; hidden_from_sender: number }>(
    db,
    'SELECT status, hidden_from_sender FROM friend_requests WHERE from_id = ? AND to_id = ?',
    me,
    other,
  );
  if (out && out.hidden_from_sender === 0) return 'request_sent';
  const inc = get(db, "SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'", other, me);
  if (inc) return 'request_received';
  return 'none';
}

// ───────────── Recherche ─────────────

export const searchSchema = z.object({ pseudo: z.string({ error: 'Pseudo : texte attendu.' }).max(100, 'Pseudo : 3 à 24 caractères.') }).strict();

/**
 * Recherche d'un pseudo **exact** (insensible à la casse). Limitée à 30 recherches par heure. Réponse identique
 * (`result: null`) si le pseudo est inconnu, invalide, non trouvable, bloqué dans un sens ou dans l'autre, ou le sien.
 */
export function searchPseudo(db: Db, me: number, raw: string, now: Date): SocialSearchResponse {
  requirePseudo(db, me);
  consumeSocialRate(db, me, 'search', now);
  const canonical = canonicalPseudo(raw);
  // Une seule requête quel que soit le cas (temps de réponse indépendant de l'existence du compte).
  const row = get<ProfileRow & { blocked: number }>(
    db,
    `SELECT p.*, EXISTS (SELECT 1 FROM blocks b WHERE (b.user_id = p.user_id AND b.blocked_id = ?)
                                                OR (b.user_id = ? AND b.blocked_id = p.user_id)) AS blocked
       FROM social_profiles p WHERE p.pseudo_canonical = ?`,
    me,
    me,
    pseudoProblem(raw) === null ? canonical : '',
  );
  if (!row || row.discoverable !== 1 || row.blocked === 1 || row.user_id === me) return { result: null };
  return { result: { ...personOf(row), relation: relationOf(db, me, row.user_id) } };
}

// ───────────── Demandes d'ami ─────────────

interface RequestRow {
  id: number;
  from_id: number;
  to_id: number;
  status: 'pending' | 'declined' | 'muted';
  hidden_from_sender: number;
  created_at: string;
  updated_at: string;
}

function friendCount(db: Db, userId: number): number {
  return get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM friendships WHERE user_a = ? OR user_b = ?', userId, userId)!.n;
}

function makeFriends(db: Db, a: number, b: number, nowIso: string): void {
  const [x, y] = pair(a, b);
  run(db, 'INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)', x, y, nowIso);
  run(db, 'DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', a, b, b, a);
}

function toOutgoing(db: Db, r: RequestRow): FriendRequest {
  return { id: r.id, person: personOf(profileRow(db, r.to_id)!), created_at: r.created_at };
}

/**
 * Envoie une demande d'ami (identifiant public obtenu par la recherche). Une demande en attente de l'autre compte
 * vaut acceptation mutuelle. Si le destinataire a bloqué l'expéditeur, la demande est enregistrée « muted » et
 * jamais délivrée (l'expéditeur la voit en attente, sans apprendre le blocage). 20 demandes par jour.
 */
export function sendFriendRequest(db: Db, me: number, publicId: string, now: Date): { request: FriendRequest | null; friend: boolean } {
  return transaction(db, () => {
    requirePseudo(db, me);
    const target = personByPublicId(db, publicId);
    if (!target || target.user_id === me) throw personNotFound();
    const other = target.user_id;
    if (get(db, 'SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?', me, other)) {
      throw conflict('Vous avez bloqué ce compte. Débloquez-le d’abord.');
    }
    if (areFriends(db, me, other)) throw conflict('Vous êtes déjà amis.');
    const iso = now.toISOString();
    const blockedByTarget = get(db, 'SELECT 1 FROM blocks WHERE user_id = ? AND blocked_id = ?', other, me) !== undefined;
    // Demande en attente dans l'autre sens : acceptation mutuelle (jamais si le destinataire m'a bloqué : sa demande
    // aurait été supprimée au blocage).
    const reverse = get<RequestRow>(db, "SELECT * FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'", other, me);
    if (reverse && !blockedByTarget) {
      if (friendCount(db, me) >= MAX_FRIENDS || friendCount(db, other) >= MAX_FRIENDS) throw conflict('Nombre maximal d’amis atteint.');
      makeFriends(db, me, other, iso);
      return { request: null, friend: true };
    }
    const existing = get<RequestRow>(db, 'SELECT * FROM friend_requests WHERE from_id = ? AND to_id = ?', me, other);
    if (existing) {
      const cooldownOver =
        existing.status === 'declined' && Date.parse(existing.updated_at) + DECLINED_COOLDOWN_DAYS * 86_400_000 <= now.getTime();
      if (cooldownOver) {
        consumeSocialRate(db, me, 'friend_request', now);
        run(
          db,
          "UPDATE friend_requests SET status = ?, hidden_from_sender = 0, created_at = ?, updated_at = ? WHERE id = ?",
          blockedByTarget ? 'muted' : 'pending',
          iso,
          iso,
          existing.id,
        );
      } else if (existing.hidden_from_sender === 1) {
        // Demande refusée ou ignorée puis annulée : réaffichée « en attente » sans être redélivrée.
        run(db, 'UPDATE friend_requests SET hidden_from_sender = 0 WHERE id = ?', existing.id);
      }
      return { request: toOutgoing(db, get<RequestRow>(db, 'SELECT * FROM friend_requests WHERE id = ?', existing.id)!), friend: false };
    }
    if (friendCount(db, me) >= MAX_FRIENDS) throw conflict('Nombre maximal d’amis atteint.');
    consumeSocialRate(db, me, 'friend_request', now);
    const { lastInsertRowid } = run(
      db,
      'INSERT INTO friend_requests (from_id, to_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      me,
      other,
      blockedByTarget ? 'muted' : 'pending',
      iso,
      iso,
    );
    return { request: toOutgoing(db, get<RequestRow>(db, 'SELECT * FROM friend_requests WHERE id = ?', lastInsertRowid)!), friend: false };
  });
}

const requestNotFound = () => notFound('Demande introuvable.');

/** Demande reçue en attente (destinataire = moi), sinon 404. */
function incomingRequest(db: Db, me: number, id: number): RequestRow {
  const r = get<RequestRow>(db, "SELECT * FROM friend_requests WHERE id = ? AND to_id = ? AND status = 'pending'", id, me);
  if (!r || blockedEither(db, me, r.from_id)) throw requestNotFound();
  return r;
}

export function acceptFriendRequest(db: Db, me: number, id: number, now: Date): Friend {
  return transaction(db, () => {
    const r = incomingRequest(db, me, id);
    if (friendCount(db, me) >= MAX_FRIENDS || friendCount(db, r.from_id) >= MAX_FRIENDS) throw conflict('Nombre maximal d’amis atteint.');
    makeFriends(db, me, r.from_id, now.toISOString());
    return { ...personOf(profileRow(db, r.from_id)!), since: now.toISOString() };
  });
}

/** Refus : l'expéditeur la voit toujours « en attente » ; aucun renvoi pendant 30 jours. */
export function declineFriendRequest(db: Db, me: number, id: number, now: Date): void {
  const r = incomingRequest(db, me, id);
  run(db, "UPDATE friend_requests SET status = 'declined', updated_at = ? WHERE id = ?", now.toISOString(), r.id);
}

/** Annulation par l'expéditeur : supprimée si en attente ; sinon masquée (le refus ou le blocage reste effectif). */
export function cancelFriendRequest(db: Db, me: number, id: number): void {
  const r = get<RequestRow>(db, 'SELECT * FROM friend_requests WHERE id = ? AND from_id = ? AND hidden_from_sender = 0', id, me);
  if (!r) throw requestNotFound();
  if (r.status === 'pending') run(db, 'DELETE FROM friend_requests WHERE id = ?', r.id);
  else run(db, 'UPDATE friend_requests SET hidden_from_sender = 1 WHERE id = ?', r.id);
}

// ───────────── Amis et blocages ─────────────

/** Fin des liens entre deux comptes (retrait d'ami, blocage) : partages révoqués dans les deux sens. */
function endSharesBetween(db: Db, a: number, b: number, nowIso: string): void {
  run(
    db,
    `UPDATE shares SET status = CASE WHEN status = 'pending' THEN 'declined' ELSE 'revoked' END, ended_at = ?
      WHERE status IN ('pending', 'active') AND ((owner_id = ? AND viewer_id = ?) OR (owner_id = ? AND viewer_id = ?))`,
    nowIso,
    a,
    b,
    b,
    a,
  );
}

export function removeFriend(db: Db, me: number, publicId: string, now: Date): void {
  transaction(db, () => {
    const p = personByPublicId(db, publicId);
    if (!p || !areFriends(db, me, p.user_id)) throw personNotFound();
    const [x, y] = pair(me, p.user_id);
    run(db, 'DELETE FROM friendships WHERE user_a = ? AND user_b = ?', x, y);
    endSharesBetween(db, me, p.user_id, now.toISOString());
  });
}

/**
 * Bloque un compte : amitié retirée, mes demandes et les invitations de groupe entre les deux supprimées, ses demandes
 * passées « muted » (toujours « en attente » chez lui), partages révoqués dans les deux sens, invitations à des défis
 * retirées. Le compte bloqué n'en est pas informé.
 */
export function blockPerson(db: Db, me: number, publicId: string, now: Date): void {
  transaction(db, () => {
    const p = personByPublicId(db, publicId);
    if (!p || p.user_id === me) throw personNotFound();
    const other = p.user_id;
    const iso = now.toISOString();
    run(db, 'INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)', me, other, iso);
    const [x, y] = pair(me, other);
    run(db, 'DELETE FROM friendships WHERE user_a = ? AND user_b = ?', x, y);
    // Mes demandes vers lui : supprimées. Les siennes vers moi : passées « muted » (jamais délivrées, toujours
    // « en attente » chez lui) pour ne pas lui révéler le blocage ; effacées au déblocage.
    run(db, 'DELETE FROM friend_requests WHERE from_id = ? AND to_id = ?', me, other);
    run(db, "UPDATE friend_requests SET status = 'muted', updated_at = ? WHERE from_id = ? AND to_id = ?", iso, other, me);
    run(db, 'DELETE FROM group_invites WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)', me, other, other, me);
    // Invitations à des défis créés par l'autre compte (et inversement) : retirées.
    run(
      db,
      `DELETE FROM challenge_participants WHERE state = 'invited' AND (
         (user_id = ? AND challenge_id IN (SELECT id FROM challenges WHERE owner_id = ?)) OR
         (user_id = ? AND challenge_id IN (SELECT id FROM challenges WHERE owner_id = ?)))`,
      me,
      other,
      other,
      me,
    );
    endSharesBetween(db, me, other, iso);
  });
}

export function unblockPerson(db: Db, me: number, publicId: string): void {
  transaction(db, () => {
    const p = personByPublicId(db, publicId);
    if (!p) throw personNotFound();
    const { changes } = run(db, 'DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?', me, p.user_id);
    if (changes === 0) throw personNotFound();
    // Les demandes envoyées pendant le blocage ne sont jamais délivrées.
    run(db, "DELETE FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'muted'", p.user_id, me);
  });
}

export function friendsOverview(db: Db, me: number, now: Date): FriendsOverview {
  ensureProfile(db, me, now);
  const friends = all<{ public_id: string; pseudo: string; created_at: string }>(
    db,
    `SELECT p.public_id, p.pseudo, f.created_at FROM friendships f
       JOIN social_profiles p ON p.user_id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
      WHERE (f.user_a = ? OR f.user_b = ?) AND p.pseudo IS NOT NULL
      ORDER BY p.pseudo_canonical`,
    me,
    me,
    me,
  ).map((r): Friend => ({ public_id: r.public_id, pseudo: r.pseudo, since: r.created_at }));
  const incoming = all<{ id: number; public_id: string; pseudo: string; created_at: string }>(
    db,
    `SELECT r.id, p.public_id, p.pseudo, r.created_at FROM friend_requests r JOIN social_profiles p ON p.user_id = r.from_id
      WHERE r.to_id = ? AND r.status = 'pending' AND p.pseudo IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE b.user_id = ? AND b.blocked_id = r.from_id)
      ORDER BY r.created_at DESC, r.id DESC`,
    me,
    me,
  ).map((r): FriendRequest => ({ id: r.id, person: { public_id: r.public_id, pseudo: r.pseudo }, created_at: r.created_at }));
  // Demandes envoyées : refusées ou ignorées (blocage) affichées comme « en attente » (aucune information révélée).
  const outgoing = all<{ id: number; public_id: string; pseudo: string; created_at: string }>(
    db,
    `SELECT r.id, p.public_id, p.pseudo, r.created_at FROM friend_requests r JOIN social_profiles p ON p.user_id = r.to_id
      WHERE r.from_id = ? AND r.hidden_from_sender = 0 AND p.pseudo IS NOT NULL
      ORDER BY r.created_at DESC, r.id DESC`,
    me,
  ).map((r): FriendRequest => ({ id: r.id, person: { public_id: r.public_id, pseudo: r.pseudo }, created_at: r.created_at }));
  const blocked = all<{ public_id: string; pseudo: string | null; created_at: string }>(
    db,
    `SELECT p.public_id, p.pseudo, b.created_at FROM blocks b JOIN social_profiles p ON p.user_id = b.blocked_id
      WHERE b.user_id = ? ORDER BY b.created_at DESC`,
    me,
  ).map((r) => ({ public_id: r.public_id, pseudo: r.pseudo ?? '', since: r.created_at }));
  return { friends, incoming, outgoing, blocked };
}

// ───────────── Activité visible ─────────────

export const ACTIVITY_DAYS = 30;
export const ACTIVITY_MAX = 30;

/** Séances terminées (musculation et cardio) des 30 derniers jours : nom, date locale, durée. Rien d'autre. */
export function sharedActivities(db: Db, userId: number, now: Date, tz: string): SharedActivity[] {
  const since = new Date(now.getTime() - ACTIVITY_DAYS * 86_400_000).toISOString();
  const workouts = all<{ name: string; started_at: string; ended_at: string | null }>(
    db,
    `SELECT name, started_at, ended_at FROM workouts WHERE user_id = ? AND status = 'done' AND started_at >= ?
      ORDER BY started_at DESC LIMIT ?`,
    userId,
    since,
    ACTIVITY_MAX,
  ).map((w): SharedActivity & { at: string } => {
    const end = w.ended_at ? Date.parse(w.ended_at) : NaN;
    const duration = Number.isFinite(end) ? Math.max(0, Math.round((end - Date.parse(w.started_at)) / 1000)) : null;
    return { kind: 'workout', name: w.name, activity: null, date: localDate(new Date(w.started_at), tz), duration_s: duration, at: w.started_at };
  });
  const cardio = all<{ activity: CardioActivity; date: string; duration_s: number; started_at: string }>(
    db,
    'SELECT activity, date, duration_s, started_at FROM cardio_sessions WHERE user_id = ? AND started_at >= ? ORDER BY started_at DESC LIMIT ?',
    userId,
    since,
    ACTIVITY_MAX,
  ).map((c): SharedActivity & { at: string } => ({
    kind: 'cardio',
    name: null,
    activity: c.activity,
    date: c.date,
    duration_s: c.duration_s,
    at: c.started_at,
  }));
  return [...workouts, ...cardio]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, ACTIVITY_MAX)
    .map(({ at: _at, ...rest }) => rest);
}

/** Activité d'un ami / d'un membre d'un groupe commun ; 404 sinon (bloqué, inconnu, sans lien). */
export function personActivity(db: Db, me: number, publicId: string, now: Date, defaultTz: string): PersonActivity {
  const p = personByPublicId(db, publicId);
  if (!p || p.user_id === me || !canSee(db, me, p.user_id)) throw personNotFound();
  const shows = p.show_workouts === 1;
  return {
    person: personOf(p),
    relation: relationOf(db, me, p.user_id),
    shows_workouts: shows,
    activities: shows ? sharedActivities(db, p.user_id, now, userTimeZone(db, p.user_id, defaultTz)) : [],
  };
}

/** Section « social » de l'export du compte : ses propres liens, sans aucune donnée des autres comptes (pseudos seuls). */
export function exportSocial(db: Db, userId: number): Record<string, unknown> {
  const profile = profileRow(db, userId);
  const pseudoOf = (id: number) => profileRow(db, id)?.pseudo ?? null;
  return {
    profile: profile ? toSocialProfile(profile) : null,
    friends: all<{ other: number; created_at: string }>(
      db,
      'SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS other, created_at FROM friendships WHERE user_a = ? OR user_b = ?',
      userId,
      userId,
      userId,
    ).map((f) => ({ pseudo: pseudoOf(f.other), since: f.created_at })),
    friend_requests_sent: all<{ to_id: number; created_at: string }>(
      db,
      'SELECT to_id, created_at FROM friend_requests WHERE from_id = ? AND hidden_from_sender = 0',
      userId,
    ).map((r) => ({ pseudo: pseudoOf(r.to_id), created_at: r.created_at })),
    friend_requests_received: all<{ from_id: number; created_at: string }>(
      db,
      "SELECT from_id, created_at FROM friend_requests WHERE to_id = ? AND status = 'pending'",
      userId,
    ).map((r) => ({ pseudo: pseudoOf(r.from_id), created_at: r.created_at })),
    blocked: all<{ blocked_id: number; created_at: string }>(db, 'SELECT blocked_id, created_at FROM blocks WHERE user_id = ?', userId).map(
      (b) => ({ pseudo: pseudoOf(b.blocked_id), since: b.created_at }),
    ),
    groups: all<{ id: number; name: string; owner_id: number; joined_at: string }>(
      db,
      `SELECT g.id, g.name, g.owner_id, m.joined_at FROM group_members m JOIN social_groups g ON g.id = m.group_id
        WHERE m.user_id = ?`,
      userId,
    ).map((g) => ({ name: g.name, owner: g.owner_id === userId, joined_at: g.joined_at })),
    challenges: all<{ title: string; metric: string; target: number | null; start_date: string; end_date: string; state: string; owner_id: number }>(
      db,
      `SELECT c.title, c.metric, c.target, c.start_date, c.end_date, p.state, c.owner_id FROM challenge_participants p
         JOIN challenges c ON c.id = p.challenge_id WHERE p.user_id = ?`,
      userId,
    ).map(({ owner_id, ...c }) => ({ ...c, owner: owner_id === userId })),
    shares_given: all<{ id: number; viewer_id: number; categories: string; status: string; expires_on: string | null; created_at: string }>(
      db,
      'SELECT id, viewer_id, categories, status, expires_on, created_at FROM shares WHERE owner_id = ?',
      userId,
    ).map((s) => ({
      with: pseudoOf(s.viewer_id),
      categories: JSON.parse(s.categories) as unknown,
      status: s.status,
      expires_on: s.expires_on,
      created_at: s.created_at,
      views: all(db, 'SELECT at, category FROM share_views WHERE share_id = ? ORDER BY at', s.id),
    })),
    shares_received: all<{ owner_id: number; categories: string; status: string; created_at: string }>(
      db,
      'SELECT owner_id, categories, status, created_at FROM shares WHERE viewer_id = ?',
      userId,
    ).map((s) => ({ from: pseudoOf(s.owner_id), categories: JSON.parse(s.categories) as unknown, status: s.status, created_at: s.created_at })),
  };
}
