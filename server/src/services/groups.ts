/**
 * Groupes et défis (phase 22, docs/SOCIAL.md). Groupes créés par un utilisateur (propriétaire), invitations d'amis
 * seulement, 20 personnes au plus (membres + invitations en attente). Défis entre amis ou dans un groupe, sur des
 * mesures d'activité (jamais le poids ni une donnée de santé), classement facultatif.
 * Toute ressource d'autrui (groupe dont on n'est pas membre, défi auquel on n'est pas convié) → 404.
 * Les comptes bloqués (dans un sens ou dans l'autre) n'apparaissent jamais l'un à l'autre.
 */
import { z } from 'zod';
import type {
  Challenge,
  ChallengeMetric,
  ChallengeParticipant,
  ChallengeSummary,
  GroupInvite,
  SocialGroup,
  SocialGroupMember,
  SocialGroupSummary,
  SocialPerson,
} from '../../../shared/types';
import {
  CHALLENGE_MAX_PARTICIPANTS,
  CHALLENGE_METRICS,
  CHALLENGE_TARGET_MAX,
  CHALLENGE_TITLE_MAX,
  challengePeriodProblem,
  challengeStatus,
  challengeValue,
  competitionRanks,
  GROUP_MAX_MEMBERS,
  GROUP_NAME_MAX,
  MAX_GROUPS_PER_USER,
  type ActivityInput,
} from '../../../shared/social';
import { all, get, run, transaction, type Db } from '../db/index';
import { badRequest, notFound } from '../errors';
import { addDaysIso, isoDateSchema, localDate } from './dates';
import { userTimeZone } from './preferences';
import { blockedEither, conflict, friendByPublicId, personOf, profileRow, publicIdSchema, requirePseudo } from './social';
import { consumeSocialRate } from './socialRate';

const groupNotFound = () => notFound('Groupe introuvable.');
const inviteNotFound = () => notFound('Invitation introuvable.');
const challengeNotFound = () => notFound('Défi introuvable.');

// Lettres, chiffres, espaces et ponctuation courante ; ni chevrons ni caractères de contrôle ou invisibles.
const FORBIDDEN_RE = /[<>\p{Cc}\p{Cf}]/u;
const labelSchema = (max: number, message: string) =>
  z
    .string({ error: message })
    .trim()
    .min(1, message)
    .max(max, message)
    .refine((s) => !FORBIDDEN_RE.test(s), message);

export const groupInputSchema = z.object({ name: labelSchema(GROUP_NAME_MAX, 'Nom du groupe : 1 à 40 caractères, sans < ni >.') }).strict();
export const groupInviteSchema = z.object({ public_id: publicIdSchema }).strict();

interface GroupRow {
  id: number;
  owner_id: number;
  name: string;
}

const isMember = (db: Db, groupId: number, userId: number) =>
  get(db, 'SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?', groupId, userId) !== undefined;

/** Groupe dont je suis membre, sinon 404. */
function memberGroup(db: Db, me: number, id: number): GroupRow {
  const g = get<GroupRow>(db, 'SELECT id, owner_id, name FROM social_groups WHERE id = ?', id);
  if (!g || !isMember(db, id, me)) throw groupNotFound();
  return g;
}

/** Groupe dont je suis propriétaire, sinon 404 (un simple membre ne le modifie pas). */
function ownedGroup(db: Db, me: number, id: number): GroupRow {
  const g = get<GroupRow>(db, 'SELECT id, owner_id, name FROM social_groups WHERE id = ? AND owner_id = ?', id, me);
  if (!g) throw groupNotFound();
  return g;
}

const occupancy = (db: Db, groupId: number): number =>
  get<{ n: number }>(
    db,
    'SELECT (SELECT COUNT(*) FROM group_members WHERE group_id = ?) + (SELECT COUNT(*) FROM group_invites WHERE group_id = ?) AS n',
    groupId,
    groupId,
  )!.n;

function summary(db: Db, me: number, g: GroupRow): SocialGroupSummary {
  const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM group_members WHERE group_id = ?', g.id)!.n;
  return { id: g.id, name: g.name, member_count: n, is_owner: g.owner_id === me };
}

export function listGroups(db: Db, me: number): SocialGroupSummary[] {
  return all<GroupRow>(
    db,
    `SELECT g.id, g.owner_id, g.name FROM social_groups g JOIN group_members m ON m.group_id = g.id
      WHERE m.user_id = ? ORDER BY g.name COLLATE NOCASE, g.id`,
    me,
  ).map((g) => summary(db, me, g));
}

export function getGroup(db: Db, me: number, id: number, now: Date, defaultTz: string): SocialGroup {
  const g = memberGroup(db, me, id);
  const members = all<{ user_id: number; public_id: string; pseudo: string }>(
    db,
    `SELECT m.user_id, p.public_id, p.pseudo FROM group_members m JOIN social_profiles p ON p.user_id = m.user_id
      WHERE m.group_id = ? AND p.pseudo IS NOT NULL ORDER BY m.joined_at, m.user_id`,
    id,
  )
    .filter((m) => m.user_id === me || !blockedEither(db, me, m.user_id))
    .map((m): SocialGroupMember => ({ public_id: m.public_id, pseudo: m.pseudo, is_owner: m.user_id === g.owner_id, is_me: m.user_id === me }));
  const pending: SocialPerson[] =
    g.owner_id === me
      ? all<{ public_id: string; pseudo: string }>(
          db,
          `SELECT p.public_id, p.pseudo FROM group_invites i JOIN social_profiles p ON p.user_id = i.to_id
            WHERE i.group_id = ? AND p.pseudo IS NOT NULL ORDER BY i.created_at`,
          id,
        )
      : [];
  // Défis du groupe, sauf ceux d'un compte bloqué dans un sens ou dans l'autre (comme dans listChallenges).
  const challenges = all<{ id: number; owner_id: number }>(db, 'SELECT id, owner_id FROM challenges WHERE group_id = ? ORDER BY start_date DESC, id DESC', id)
    .filter((c) => c.owner_id === me || !blockedEither(db, me, c.owner_id))
    .map((c) => challengeSummary(db, me, c.id, now, defaultTz));
  return { ...summary(db, me, g), members, pending, challenges };
}

export function createGroup(db: Db, me: number, name: string, now: Date): SocialGroupSummary {
  return transaction(db, () => {
    requirePseudo(db, me);
    const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?', me)!.n;
    if (n >= MAX_GROUPS_PER_USER) throw conflict('Nombre maximal de groupes atteint.');
    consumeSocialRate(db, me, 'group', now);
    const iso = now.toISOString();
    const { lastInsertRowid: id } = run(db, 'INSERT INTO social_groups (owner_id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', me, name, iso, iso);
    run(db, 'INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)', id, me, iso);
    return summary(db, me, { id, owner_id: me, name });
  });
}

export function renameGroup(db: Db, me: number, id: number, name: string, now: Date): SocialGroupSummary {
  const g = ownedGroup(db, me, id);
  run(db, 'UPDATE social_groups SET name = ?, updated_at = ? WHERE id = ?', name, now.toISOString(), id);
  return summary(db, me, { ...g, name });
}

export function deleteGroup(db: Db, me: number, id: number): void {
  ownedGroup(db, me, id);
  run(db, 'DELETE FROM social_groups WHERE id = ?', id);
}

/** Invite un ami (propriétaire seulement) ; 20 personnes au plus, invitations comprises ; 40 invitations par jour. */
export function inviteToGroup(db: Db, me: number, id: number, publicId: string, now: Date): SocialPerson {
  return transaction(db, () => {
    ownedGroup(db, me, id);
    const friend = friendByPublicId(db, me, publicId);
    if (isMember(db, id, friend.user_id)) throw conflict('Cette personne fait déjà partie du groupe.');
    if (get(db, 'SELECT 1 FROM group_invites WHERE group_id = ? AND to_id = ?', id, friend.user_id)) return personOf(friend);
    if (occupancy(db, id) >= GROUP_MAX_MEMBERS) throw conflict('Le groupe est complet (20 personnes au plus, invitations comprises).');
    consumeSocialRate(db, me, 'group_invite', now);
    run(db, 'INSERT INTO group_invites (group_id, from_id, to_id, created_at) VALUES (?, ?, ?, ?)', id, me, friend.user_id, now.toISOString());
    return personOf(friend);
  });
}

export function listGroupInvites(db: Db, me: number): GroupInvite[] {
  return all<{ id: number; group_name: string; public_id: string; pseudo: string; created_at: string; from_id: number }>(
    db,
    `SELECT i.id, g.name AS group_name, p.public_id, p.pseudo, i.created_at, i.from_id FROM group_invites i
       JOIN social_groups g ON g.id = i.group_id JOIN social_profiles p ON p.user_id = i.from_id
      WHERE i.to_id = ? AND p.pseudo IS NOT NULL ORDER BY i.created_at DESC`,
    me,
  )
    .filter((i) => !blockedEither(db, me, i.from_id))
    .map((i) => ({ id: i.id, group_name: i.group_name, from: { public_id: i.public_id, pseudo: i.pseudo }, created_at: i.created_at }));
}

function myInvite(db: Db, me: number, id: number): { id: number; group_id: number; from_id: number } {
  const i = get<{ id: number; group_id: number; from_id: number }>(db, 'SELECT id, group_id, from_id FROM group_invites WHERE id = ? AND to_id = ?', id, me);
  if (!i || blockedEither(db, me, i.from_id)) throw inviteNotFound();
  return i;
}

export function acceptGroupInvite(db: Db, me: number, id: number, now: Date): SocialGroupSummary {
  return transaction(db, () => {
    const i = myInvite(db, me, id);
    requirePseudo(db, me);
    const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM group_members WHERE user_id = ?', me)!.n;
    if (n >= MAX_GROUPS_PER_USER) throw conflict('Nombre maximal de groupes atteint.');
    run(db, 'DELETE FROM group_invites WHERE id = ?', i.id);
    run(db, 'INSERT OR IGNORE INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)', i.group_id, me, now.toISOString());
    return summary(db, me, get<GroupRow>(db, 'SELECT id, owner_id, name FROM social_groups WHERE id = ?', i.group_id)!);
  });
}

export function declineGroupInvite(db: Db, me: number, id: number): void {
  const i = myInvite(db, me, id);
  run(db, 'DELETE FROM group_invites WHERE id = ?', i.id);
}

/** Retire un membre du groupe et de ses défis de groupe. */
function removeMembership(db: Db, groupId: number, userId: number): void {
  run(db, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', groupId, userId);
  run(
    db,
    'DELETE FROM challenge_participants WHERE user_id = ? AND challenge_id IN (SELECT id FROM challenges WHERE group_id = ?)',
    userId,
    groupId,
  );
}

/** Quitter un groupe : le propriétaire le transmet au membre le plus ancien (groupe supprimé s'il était seul). */
export function leaveGroup(db: Db, me: number, id: number, now: Date): void {
  transaction(db, () => {
    const g = memberGroup(db, me, id);
    removeMembership(db, id, me);
    if (g.owner_id !== me) return;
    const next = get<{ user_id: number }>(db, 'SELECT user_id FROM group_members WHERE group_id = ? ORDER BY joined_at, user_id LIMIT 1', id);
    if (!next) run(db, 'DELETE FROM social_groups WHERE id = ?', id);
    else run(db, 'UPDATE social_groups SET owner_id = ?, updated_at = ? WHERE id = ?', next.user_id, now.toISOString(), id);
  });
}

export function removeGroupMember(db: Db, me: number, id: number, publicId: string): void {
  transaction(db, () => {
    ownedGroup(db, me, id);
    const p = get<{ user_id: number }>(db, 'SELECT user_id FROM social_profiles WHERE public_id = ?', publicId);
    if (!p || p.user_id === me) throw notFound('Personne introuvable.');
    if (isMember(db, id, p.user_id)) removeMembership(db, id, p.user_id);
    else {
      const { changes } = run(db, 'DELETE FROM group_invites WHERE group_id = ? AND to_id = ?', id, p.user_id);
      if (changes === 0) throw notFound('Personne introuvable.');
    }
  });
}

// ───────────── Défis ─────────────

export const challengeInputSchema = z
  .object({
    title: labelSchema(CHALLENGE_TITLE_MAX, 'Titre du défi : 1 à 60 caractères, sans < ni >.'),
    metric: z.enum(CHALLENGE_METRICS as [ChallengeMetric, ...ChallengeMetric[]], { error: 'Mesure du défi inconnue.' }),
    target: z.number({ error: 'Objectif : nombre entier attendu.' }).int('Objectif : nombre entier attendu.').min(1, 'Objectif : au moins 1.').nullable(),
    start_date: isoDateSchema,
    end_date: isoDateSchema,
    leaderboard: z.boolean({ error: 'Classement : booléen attendu.' }),
    group_id: z.number({ error: 'Groupe invalide.' }).int('Groupe invalide.').positive('Groupe invalide.').nullable().optional(),
    friends: z.array(publicIdSchema).max(CHALLENGE_MAX_PARTICIPANTS - 1, 'Trop de participants (20 au plus).').optional(),
  })
  .strict();

interface ChallengeRow {
  id: number;
  owner_id: number;
  group_id: number | null;
  title: string;
  metric: ChallengeMetric;
  target: number | null;
  start_date: string;
  end_date: string;
  leaderboard: number;
}

const PERIOD_MESSAGES = {
  order: 'Période du défi : la fin doit suivre le début.',
  too_long: 'Période du défi : 92 jours au plus.',
  too_old: 'Période du défi : début au plus 7 jours dans le passé.',
  too_far: 'Période du défi : début au plus 92 jours dans le futur.',
} as const;

const participantState = (db: Db, challengeId: number, userId: number) =>
  get<{ state: 'invited' | 'joined' }>(db, 'SELECT state FROM challenge_participants WHERE challenge_id = ? AND user_id = ?', challengeId, userId)
    ?.state;

/** Défi visible : participant (invité ou inscrit) ou membre du groupe du défi ; sinon 404. */
function visibleChallenge(db: Db, me: number, id: number): ChallengeRow {
  const c = get<ChallengeRow>(db, 'SELECT * FROM challenges WHERE id = ?', id);
  if (!c) throw challengeNotFound();
  if (participantState(db, id, me)) return c;
  if (c.group_id !== null && isMember(db, c.group_id, me)) return c;
  throw challengeNotFound();
}

/** Activité d'un participant sur la période (dates locales dans son fuseau). */
function activityOf(db: Db, userId: number, start: string, end: string, defaultTz: string): ActivityInput {
  const tz = userTimeZone(db, userId, defaultTz);
  // Fenêtre UTC élargie d'un jour de chaque côté, puis filtre sur la date locale.
  const from = `${addDaysIso(start, -1)}T00:00:00.000Z`;
  const to = `${addDaysIso(end, 2)}T00:00:00.000Z`;
  const workoutDates = all<{ started_at: string }>(
    db,
    "SELECT started_at FROM workouts WHERE user_id = ? AND status = 'done' AND started_at >= ? AND started_at < ?",
    userId,
    from,
    to,
  ).map((w) => localDate(new Date(w.started_at), tz));
  const cardio = all<{ date: string; duration_s: number }>(
    db,
    'SELECT date, duration_s FROM cardio_sessions WHERE user_id = ? AND date BETWEEN ? AND ?',
    userId,
    start,
    end,
  );
  const loggedDates = all<{ date: string }>(db, 'SELECT DISTINCT date FROM diary_entries WHERE user_id = ? AND date BETWEEN ? AND ?', userId, start, end).map(
    (d) => d.date,
  );
  return { workoutDates, cardio, loggedDates };
}

function valueOf(db: Db, c: ChallengeRow, userId: number, defaultTz: string): number {
  return challengeValue(c.metric, activityOf(db, userId, c.start_date, c.end_date, defaultTz), c.start_date, c.end_date);
}

function today(db: Db, me: number, now: Date, defaultTz: string): string {
  return localDate(now, userTimeZone(db, me, defaultTz));
}

function toSummary(db: Db, me: number, c: ChallengeRow, now: Date, defaultTz: string): ChallengeSummary {
  const state = participantState(db, c.id, me);
  const groupName = c.group_id === null ? null : (get<{ name: string }>(db, 'SELECT name FROM social_groups WHERE id = ?', c.group_id)?.name ?? null);
  return {
    id: c.id,
    title: c.title,
    metric: c.metric,
    target: c.target,
    start_date: c.start_date,
    end_date: c.end_date,
    leaderboard: c.leaderboard === 1,
    status: challengeStatus(c.start_date, c.end_date, today(db, me, now, defaultTz)),
    group_name: groupName,
    is_owner: c.owner_id === me,
    my_state: state === 'joined' ? 'joined' : 'invited',
    my_value: state === 'joined' ? valueOf(db, c, me, defaultTz) : 0,
  };
}

function challengeSummary(db: Db, me: number, id: number, now: Date, defaultTz: string): ChallengeSummary {
  return toSummary(db, me, get<ChallengeRow>(db, 'SELECT * FROM challenges WHERE id = ?', id)!, now, defaultTz);
}

export function listChallenges(db: Db, me: number, now: Date, defaultTz: string): ChallengeSummary[] {
  return all<ChallengeRow>(
    db,
    `SELECT c.* FROM challenges c JOIN challenge_participants p ON p.challenge_id = c.id
      WHERE p.user_id = ? ORDER BY c.end_date DESC, c.id DESC LIMIT 100`,
    me,
  )
    .filter((c) => c.owner_id === me || !blockedEither(db, me, c.owner_id))
    .map((c) => toSummary(db, me, c, now, defaultTz));
}

/**
 * Détail d'un défi : participants inscrits (pseudo et, si le classement est activé, valeur et rang). Sans
 * classement, seule ma valeur est donnée (ni valeur, ni rang, ni total des autres).
 */
export function getChallenge(db: Db, me: number, id: number, now: Date, defaultTz: string): Challenge {
  const c = visibleChallenge(db, me, id);
  const rows = all<{ user_id: number; public_id: string; pseudo: string; state: string }>(
    db,
    `SELECT p.user_id, s.public_id, s.pseudo, p.state FROM challenge_participants p JOIN social_profiles s ON s.user_id = p.user_id
      WHERE p.challenge_id = ? AND s.pseudo IS NOT NULL ORDER BY s.pseudo_canonical`,
    id,
  ).filter((r) => r.user_id === me || !blockedEither(db, me, r.user_id));
  const joined = rows.filter((r) => r.state === 'joined');
  const values = joined.map((r) => valueOf(db, c, r.user_id, defaultTz));
  const ranks = competitionRanks(values);
  const leaderboard = c.leaderboard === 1;
  const participants: ChallengeParticipant[] = joined.map((r, i) => {
    const mine = r.user_id === me;
    const visible = leaderboard || mine;
    return {
      public_id: r.public_id,
      pseudo: r.pseudo,
      is_me: mine,
      value: visible ? values[i]! : null,
      rank: leaderboard ? ranks[i]! : null,
      reached_target: visible && c.target !== null && values[i]! >= c.target,
    };
  });
  if (leaderboard) participants.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || a.pseudo.localeCompare(b.pseudo));
  return {
    ...toSummary(db, me, c, now, defaultTz),
    participants,
    total: leaderboard ? values.reduce((s, v) => s + v, 0) : null,
    invited_count: rows.length - joined.length,
  };
}

export function createChallenge(db: Db, me: number, input: z.infer<typeof challengeInputSchema>, now: Date, defaultTz: string): Challenge {
  const id = transaction(db, () => {
    requirePseudo(db, me);
    const problem = challengePeriodProblem(input.start_date, input.end_date, today(db, me, now, defaultTz));
    if (problem) throw badRequest(PERIOD_MESSAGES[problem]);
    if (input.target !== null && input.target > CHALLENGE_TARGET_MAX[input.metric]) throw badRequest('Objectif trop élevé pour cette mesure.');
    const groupId = input.group_id ?? null;
    let invited: number[];
    if (groupId !== null) {
      memberGroup(db, me, groupId);
      invited = all<{ user_id: number }>(db, 'SELECT user_id FROM group_members WHERE group_id = ? AND user_id <> ?', groupId, me)
        .map((m) => m.user_id)
        .filter((u) => !blockedEither(db, me, u));
    } else {
      const ids = [...new Set(input.friends ?? [])];
      if (ids.length === 0) throw badRequest('Choisissez un groupe ou au moins un ami.');
      invited = ids.map((pid) => friendByPublicId(db, me, pid).user_id);
    }
    consumeSocialRate(db, me, 'challenge', now);
    const iso = now.toISOString();
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO challenges (owner_id, group_id, title, metric, target, start_date, end_date, leaderboard, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      me,
      groupId,
      input.title,
      input.metric,
      input.target,
      input.start_date,
      input.end_date,
      input.leaderboard ? 1 : 0,
      iso,
    );
    run(db, "INSERT INTO challenge_participants (challenge_id, user_id, state, invited_at, joined_at) VALUES (?, ?, 'joined', ?, ?)", lastInsertRowid, me, iso, iso);
    for (const u of invited) {
      run(db, "INSERT OR IGNORE INTO challenge_participants (challenge_id, user_id, state, invited_at) VALUES (?, ?, 'invited', ?)", lastInsertRowid, u, iso);
    }
    return lastInsertRowid;
  });
  return getChallenge(db, me, id, now, defaultTz);
}

/** Rejoindre : invitation acceptée, ou défi du groupe dont je suis membre. Défi terminé → 409. */
export function joinChallenge(db: Db, me: number, id: number, now: Date, defaultTz: string): Challenge {
  transaction(db, () => {
    const c = visibleChallenge(db, me, id);
    if (c.owner_id !== me && blockedEither(db, me, c.owner_id)) throw challengeNotFound();
    if (challengeStatus(c.start_date, c.end_date, today(db, me, now, defaultTz)) === 'finished') throw conflict('Ce défi est terminé.');
    const iso = now.toISOString();
    run(
      db,
      `INSERT INTO challenge_participants (challenge_id, user_id, state, invited_at, joined_at) VALUES (?, ?, 'joined', ?, ?)
       ON CONFLICT (challenge_id, user_id) DO UPDATE SET state = 'joined', joined_at = COALESCE(joined_at, excluded.joined_at)`,
      id,
      me,
      iso,
      iso,
    );
  });
  return getChallenge(db, me, id, now, defaultTz);
}

/** Quitter un défi (ou refuser l'invitation). Le créateur supprime son défi au lieu de le quitter. */
export function leaveChallenge(db: Db, me: number, id: number): void {
  const c = visibleChallenge(db, me, id);
  if (!participantState(db, id, me)) throw challengeNotFound();
  if (c.owner_id === me) throw conflict('Vous avez créé ce défi : supprimez-le plutôt.');
  run(db, 'DELETE FROM challenge_participants WHERE challenge_id = ? AND user_id = ?', id, me);
}

export function deleteChallenge(db: Db, me: number, id: number): void {
  const { changes } = run(db, 'DELETE FROM challenges WHERE id = ? AND owner_id = ?', id, me);
  if (changes === 0) throw challengeNotFound();
}

/** Le pseudo d'un profil (utilitaire d'export / journal). */
export const pseudoOf = (db: Db, userId: number): string | null => profileRow(db, userId)?.pseudo ?? null;
