/**
 * Journal d'audit (docs/SECURITE.md §4) : événements de sécurité, jamais de secret dans `details`.
 * Rétention 365 jours. Visible par l'admin (tout) et par chaque utilisateur (ses événements).
 */
import type { AuditEntry, AuditEvent } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';

export const AUDIT_RETENTION_DAYS = 365;

export type AuditDetails = Record<string, string | number | boolean | null>;

export interface AuditInput {
  event: AuditEvent;
  /** Compte concerné. */
  userId?: number | null;
  /** Auteur, s'il diffère du compte concerné (admin). */
  actorId?: number | null;
  /** Nom d'utilisateur (instantané : conservé après la suppression du compte). */
  username?: string | null;
  ip?: string | null;
  details?: AuditDetails;
}

/** Clés interdites dans `details` (défense en profondeur contre l'enregistrement d'un secret). */
const FORBIDDEN_KEYS = /pass|secret|token|code|ticket|challenge|key|hash/i;

export function audit(db: Db, now: Date, e: AuditInput): void {
  const details: AuditDetails = {};
  for (const [k, v] of Object.entries(e.details ?? {})) {
    if (FORBIDDEN_KEYS.test(k)) continue;
    details[k] = typeof v === 'string' ? v.slice(0, 200) : v;
  }
  let username = e.username ?? null;
  if (username === null && e.userId != null) {
    username = get<{ username: string }>(db, 'SELECT username FROM users WHERE id = ?', e.userId)?.username ?? null;
  }
  run(
    db,
    'INSERT INTO audit_log (at, event, user_id, actor_id, username, ip, details) VALUES (?, ?, ?, ?, ?, ?, ?)',
    now.toISOString(),
    e.event,
    e.userId ?? null,
    e.actorId ?? null,
    username,
    e.ip?.slice(0, 64) ?? null,
    JSON.stringify(details),
  );
}

interface AuditRow {
  id: number;
  at: string;
  event: AuditEvent;
  user_id: number | null;
  actor_id: number | null;
  username: string | null;
  actor_username: string | null;
  ip: string | null;
  details: string;
}

const toEntry = (r: AuditRow): AuditEntry => ({
  id: r.id,
  at: r.at,
  event: r.event,
  user_id: r.user_id,
  actor_id: r.actor_id,
  username: r.username,
  actor_username: r.actor_username,
  ip: r.ip,
  details: JSON.parse(r.details) as AuditEntry['details'],
});

export interface AuditQuery {
  event?: AuditEvent | undefined;
  userId?: number | undefined;
  before?: number | undefined;
  limit: number;
}

/** Entrées du journal, les plus récentes d'abord (pagination par curseur `before` = id). */
export function listAudit(db: Db, q: AuditQuery): AuditEntry[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (q.event) {
    where.push('a.event = ?');
    params.push(q.event);
  }
  if (q.userId !== undefined) {
    where.push('a.user_id = ?');
    params.push(q.userId);
  }
  if (q.before !== undefined) {
    where.push('a.id < ?');
    params.push(q.before);
  }
  // Nom de l'auteur par jointure (null si aucun auteur ou compte supprimé : actor_id est alors détaché).
  const sql = `SELECT a.*, actor.username AS actor_username
    FROM audit_log a LEFT JOIN users actor ON actor.id = a.actor_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY a.id DESC LIMIT ?`;
  return all<AuditRow>(db, sql, ...params, q.limit).map(toEntry);
}

/** Purge des entrées de plus de 365 jours. */
export function purgeAudit(db: Db, now: Date): number {
  const limit = new Date(now.getTime() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  return run(db, 'DELETE FROM audit_log WHERE at < ?', limit).changes;
}

/** Après suppression d'un compte : identifiants anonymisés (ils peuvent être réattribués), nom conservé. */
export function detachAuditUser(db: Db, userId: number): void {
  run(db, 'UPDATE audit_log SET user_id = NULL WHERE user_id = ?', userId);
  run(db, 'UPDATE audit_log SET actor_id = NULL WHERE actor_id = ?', userId);
}

/** Vrai si l'événement a déjà été journalisé pour ce compte depuis `since` (limitation de fréquence). */
export function auditedSince(db: Db, event: AuditEvent, userId: number | null, since: Date): boolean {
  return (
    get(
      db,
      `SELECT 1 FROM audit_log WHERE event = ? AND ${userId === null ? 'user_id IS NULL' : 'user_id = ?'} AND at >= ? LIMIT 1`,
      ...(userId === null ? [event, since.toISOString()] : [event, userId, since.toISOString()]),
    ) !== undefined
  );
}
