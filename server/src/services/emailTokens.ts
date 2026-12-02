/**
 * Jetons envoyés par e-mail (phase 10) : vérification d'adresse, réinitialisation du mot de passe, changement
 * d'adresse. Jeton aléatoire 256 bits, seul son SHA-256 est stocké ; usage unique ; expiration. Liens (fragment :
 * jamais transmis dans les journaux ni dans le Referer) :
 *   `${PUBLIC_URL}/verifier-email#<jeton>` (vérification et changement d'adresse)
 *   `${PUBLIC_URL}/reinitialiser#<jeton>` (réinitialisation par e-mail ; le lien admin reste `/reinitialisation#…`)
 */
import { get, run, type Db } from '../db/index';
import { randomToken, sha256Hex } from './crypto';

export type EmailTokenPurpose = 'verify' | 'reset' | 'email_change';

const HOUR_MS = 60 * 60 * 1000;
export const TOKEN_HOURS: Record<EmailTokenPurpose, number> = { verify: 48, reset: 1, email_change: 24 };
/** Lien de réinitialisation envoyé par le super admin : 24 h (comme les liens de l'admin). */
export const ADMIN_RESET_HOURS = 24;

export interface EmailTokenRow {
  id: number;
  user_id: number;
  purpose: EmailTokenPurpose;
  token_hash: string;
  email: string;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export const verifyEmailUrl = (publicUrl: string, token: string) => `${publicUrl}/verifier-email#${token}`;
export const resetPasswordUrl = (publicUrl: string, token: string) => `${publicUrl}/reinitialiser#${token}`;

/**
 * Crée un jeton ; les jetons précédents non utilisés du même usage pour ce compte sont invalidés (seul le dernier
 * lien envoyé fonctionne).
 */
export function createEmailToken(
  db: Db,
  now: Date,
  t: { userId: number; purpose: EmailTokenPurpose; email: string; hours?: number; createdBy?: number | null },
): { token: string; row: EmailTokenRow } {
  const token = randomToken();
  const iso = now.toISOString();
  run(db, 'UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND purpose = ? AND used_at IS NULL', iso, t.userId, t.purpose);
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO email_tokens (user_id, purpose, token_hash, email, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    t.userId,
    t.purpose,
    sha256Hex(token),
    t.email,
    t.createdBy ?? null,
    iso,
    new Date(now.getTime() + (t.hours ?? TOKEN_HOURS[t.purpose]) * HOUR_MS).toISOString(),
  );
  return { token, row: get<EmailTokenRow>(db, 'SELECT * FROM email_tokens WHERE id = ?', lastInsertRowid)! };
}

/** Jeton utilisable (non utilisé, non expiré, compte non désactivé) pour l'un des usages demandés. */
export function findValidEmailToken(db: Db, now: Date, token: string, purposes: readonly EmailTokenPurpose[]): EmailTokenRow | undefined {
  const row = get<EmailTokenRow>(db, 'SELECT * FROM email_tokens WHERE token_hash = ?', sha256Hex(token));
  if (!row || row.used_at || !purposes.includes(row.purpose) || Date.parse(row.expires_at) <= now.getTime()) return undefined;
  const user = get<{ status: string }>(db, 'SELECT status FROM users WHERE id = ?', row.user_id);
  if (!user || user.status === 'disabled') return undefined;
  return row;
}

/** Consomme le jeton (usage unique, atomique). Faux si déjà utilisé entre-temps. */
export function consumeEmailToken(db: Db, id: number, nowIso: string): boolean {
  return run(db, 'UPDATE email_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL', nowIso, id).changes === 1;
}

/** Jetons d'un usage créés depuis `since` pour un compte (limitation des envois). */
export function tokensSince(db: Db, userId: number, purpose: EmailTokenPurpose, since: Date): number {
  return get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM email_tokens WHERE user_id = ? AND purpose = ? AND created_at >= ?',
    userId,
    purpose,
    since.toISOString(),
  )!.n;
}
