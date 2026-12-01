/**
 * Invitations (inscription sur invitation uniquement) et liens de réinitialisation (docs/SECURITE.md §2).
 * Jetons aléatoires 256 bits, seul leur SHA-256 est stocké ; usage unique ; expiration ; révocables.
 * Liens : `${PUBLIC_URL}/invitation#<jeton>` et `${PUBLIC_URL}/reinitialisation#<jeton>` (fragment : jamais transmis
 * dans les journaux ni dans le Referer).
 */
import type { InvitationInfo, InvitationPreview, ResetPreview, UserRole } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { randomToken, sha256Hex } from './crypto';
import { LEGACY_USER_ID, activeAdminCount, getUserRow } from './users';

export const INVITATION_DEFAULT_HOURS = 24;
export const INVITATION_MAX_HOURS = 168;
export const BOOTSTRAP_HOURS = 1;
export const RESET_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

export interface InvitationRow {
  id: number;
  token_hash: string;
  role: UserRole;
  suggested_name: string | null;
  access_email: string | null;
  claims_user_id: number | null;
  bootstrap: number;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  used_by: number | null;
  revoked_at: string | null;
}

export const invitationUrl = (publicUrl: string, token: string) => `${publicUrl}/invitation#${token}`;
export const resetUrl = (publicUrl: string, token: string) => `${publicUrl}/reinitialisation#${token}`;

export function toInvitationInfo(r: InvitationRow, url?: string): InvitationInfo {
  return {
    id: r.id,
    role: r.role,
    suggested_name: r.suggested_name,
    created_at: r.created_at,
    expires_at: r.expires_at,
    used_at: r.used_at,
    revoked: r.revoked_at !== null,
    ...(url ? { url } : {}),
  };
}

export interface NewInvitation {
  role: UserRole;
  suggestedName?: string | null;
  accessEmail?: string | null;
  hours?: number;
  createdBy?: number | null;
  claimsUserId?: number | null;
  bootstrap?: boolean;
}

export function createInvitation(db: Db, now: Date, inv: NewInvitation): { token: string; row: InvitationRow } {
  const token = randomToken();
  const hours = inv.hours ?? INVITATION_DEFAULT_HOURS;
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO invitations (token_hash, role, suggested_name, access_email, claims_user_id, bootstrap, created_by,
       created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    inv.role,
    inv.suggestedName ?? null,
    inv.accessEmail ?? null,
    inv.claimsUserId ?? null,
    inv.bootstrap ? 1 : 0,
    inv.createdBy ?? null,
    now.toISOString(),
    new Date(now.getTime() + hours * HOUR_MS).toISOString(),
  );
  return { token, row: get<InvitationRow>(db, 'SELECT * FROM invitations WHERE id = ?', lastInsertRowid)! };
}

/** Invitation utilisable (ni utilisée, ni révoquée, ni expirée), sinon undefined. */
export function findValidInvitation(db: Db, now: Date, token: string): InvitationRow | undefined {
  const row = get<InvitationRow>(db, 'SELECT * FROM invitations WHERE token_hash = ?', sha256Hex(token));
  if (!row || row.used_at || row.revoked_at || Date.parse(row.expires_at) <= now.getTime()) return undefined;
  return row;
}

/** Le compte réclamé possède des données (installation mono-utilisateur existante). */
function userHasData(db: Db, userId: number): boolean {
  return (
    get(
      db,
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM profile WHERE user_id = ?1) OR EXISTS (SELECT 1 FROM weights WHERE user_id = ?1)
         OR EXISTS (SELECT 1 FROM diary_entries WHERE user_id = ?1) OR EXISTS (SELECT 1 FROM workouts WHERE user_id = ?1)
         OR EXISTS (SELECT 1 FROM foods WHERE user_id = ?1) OR EXISTS (SELECT 1 FROM water_entries WHERE user_id = ?1)`,
      userId,
    ) !== undefined
  );
}

export function invitationPreview(db: Db, row: InvitationRow): InvitationPreview {
  return {
    valid: true,
    role: row.role,
    suggested_name: row.suggested_name,
    claims_existing_data: row.claims_user_id !== null && userHasData(db, row.claims_user_id),
    expires_at: row.expires_at,
  };
}

export function listInvitations(db: Db): InvitationRow[] {
  return all<InvitationRow>(db, 'SELECT * FROM invitations ORDER BY id DESC LIMIT 200');
}

/**
 * Compte à réclamer par une invitation admin d'amorçage : l'utilisateur n° 1 s'il est encore `pending`
 * (données mono-utilisateur rattachées par la migration 006) et s'il n'existe aucun admin actif.
 */
export function claimableUserId(db: Db): number | null {
  const u = getUserRow(db, LEGACY_USER_ID);
  return u && u.status === 'pending' && activeAdminCount(db) === 0 ? u.id : null;
}

/**
 * Invitation d'amorçage (au démarrage) : s'il n'existe aucun admin actif, les invitations d'amorçage non utilisées
 * sont révoquées et une nouvelle invitation admin (1 h) est créée. Renvoie son lien, ou null.
 */
export function ensureBootstrapInvitation(db: Db, publicUrl: string, now: Date): string | null {
  if (activeAdminCount(db) > 0) return null;
  run(
    db,
    'UPDATE invitations SET revoked_at = ? WHERE bootstrap = 1 AND used_at IS NULL AND revoked_at IS NULL',
    now.toISOString(),
  );
  const { token } = createInvitation(db, now, {
    role: 'admin',
    hours: BOOTSTRAP_HOURS,
    bootstrap: true,
    claimsUserId: claimableUserId(db),
  });
  return invitationUrl(publicUrl, token);
}

/** Cadre bien visible pour le lien d'amorçage dans les journaux du conteneur. */
export function bootstrapBanner(url: string): string {
  const lines = [
    'AUCUN ADMINISTRATEUR ACTIF : invitation administrateur à usage unique (valable 1 heure).',
    'Ouvrez ce lien sur votre iPhone pour créer le compte administrateur :',
    url,
    'Lien régénéré à chaque démarrage tant qu’aucun administrateur n’est actif.',
  ];
  const width = Math.max(...lines.map((l) => l.length));
  const bar = '═'.repeat(width + 2);
  return ['', `╔${bar}╗`, ...lines.map((l) => `║ ${l.padEnd(width)} ║`), `╚${bar}╝`, ''].join('\n');
}

// ───────────── Réinitialisations ─────────────

export interface ResetRow {
  id: number;
  token_hash: string;
  user_id: number;
  remove_2fa: number;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

/** Crée un lien de réinitialisation (les liens précédents non utilisés du compte sont invalidés). */
export function createReset(
  db: Db,
  now: Date,
  r: { userId: number; remove2fa: boolean; createdBy: number | null },
): { token: string; row: ResetRow } {
  const token = randomToken();
  const iso = now.toISOString();
  run(db, 'UPDATE reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL', iso, r.userId);
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO reset_tokens (token_hash, user_id, remove_2fa, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    sha256Hex(token),
    r.userId,
    r.remove2fa ? 1 : 0,
    r.createdBy,
    iso,
    new Date(now.getTime() + RESET_HOURS * HOUR_MS).toISOString(),
  );
  return { token, row: get<ResetRow>(db, 'SELECT * FROM reset_tokens WHERE id = ?', lastInsertRowid)! };
}

export function findValidReset(db: Db, now: Date, token: string): ResetRow | undefined {
  const row = get<ResetRow>(db, 'SELECT * FROM reset_tokens WHERE token_hash = ?', sha256Hex(token));
  if (!row || row.used_at || Date.parse(row.expires_at) <= now.getTime()) return undefined;
  const user = getUserRow(db, row.user_id);
  if (!user || user.status === 'disabled') return undefined;
  return row;
}

export function resetPreview(db: Db, row: ResetRow): ResetPreview {
  const user = getUserRow(db, row.user_id)!;
  return {
    valid: true,
    username: user.username,
    display_name: user.display_name,
    remove_2fa: row.remove_2fa === 1,
    expires_at: row.expires_at,
  };
}
