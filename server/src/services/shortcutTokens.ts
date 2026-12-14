/**
 * Jetons d'accès personnels des Raccourcis iPhone (phase 21, docs/SECURITE.md §6).
 * - Jeton `fwa_` + 256 bits aléatoires (base64url), affiché une seule fois ; seul son SHA-256 est stocké.
 * - Portées minimales en écriture seule (`water:write`, `weight:write`, `steps:write`, `wellbeing:write`) ;
 *   aucune route de lecture n'accepte un jeton.
 * - Expiration obligatoire (30 à 365 jours), révocation, date de dernière utilisation et nombre d'usages.
 * - 10 jetons actifs au plus par compte. Le compte doit être actif et son consentement à jour.
 */
import type { ShortcutScope, ShortcutToken } from '../../../shared/types';
import { SHORTCUT_SCOPES } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { AppError, notFound } from '../errors';
import { randomToken, sha256Hex } from './crypto';

export const TOKEN_PREFIX = 'fwa_';
export const TOKEN_RE = /^fwa_[A-Za-z0-9_-]{43}$/;
export const MAX_ACTIVE_TOKENS = 10;
const DAY_MS = 86_400_000;

interface TokenRow {
  id: number;
  user_id: number;
  name: string;
  prefix: string;
  scopes: string;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  use_count: number;
  revoked_at: string | null;
}

const COLUMNS = 'id, user_id, name, prefix, scopes, created_at, expires_at, last_used_at, use_count, revoked_at';

function parseScopes(s: string): ShortcutScope[] {
  try {
    const v = JSON.parse(s) as unknown;
    return Array.isArray(v) ? v.filter((x): x is ShortcutScope => (SHORTCUT_SCOPES as readonly unknown[]).includes(x)) : [];
  } catch {
    return [];
  }
}

function toToken(r: TokenRow, nowIso: string): ShortcutToken {
  return {
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    scopes: parseScopes(r.scopes),
    created_at: r.created_at,
    expires_at: r.expires_at,
    last_used_at: r.last_used_at,
    use_count: r.use_count,
    revoked_at: r.revoked_at,
    status: r.revoked_at ? 'revoked' : r.expires_at <= nowIso ? 'expired' : 'active',
  };
}

/** Jetons du compte, les plus récents d'abord (les révoqués ou expirés depuis plus de 90 jours sont omis). */
export function listShortcutTokens(db: Db, userId: number, now: Date): ShortcutToken[] {
  const nowIso = now.toISOString();
  const cutoff = new Date(now.getTime() - 90 * DAY_MS).toISOString();
  return all<TokenRow>(
    db,
    `SELECT ${COLUMNS} FROM shortcut_tokens WHERE user_id = ?
       AND (revoked_at IS NULL OR revoked_at > ?) AND expires_at > ?
     ORDER BY created_at DESC, id DESC LIMIT 50`,
    userId,
    cutoff,
    cutoff,
  ).map((r) => toToken(r, nowIso));
}

export function countActiveTokens(db: Db, userId: number, nowIso: string): number {
  return get<{ n: number }>(
    db,
    'SELECT COUNT(*) AS n FROM shortcut_tokens WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?',
    userId,
    nowIso,
  )!.n;
}

/** Crée un jeton ; renvoie le jeton en clair (à n'afficher qu'une fois) et sa description. */
export function createShortcutToken(
  db: Db,
  userId: number,
  input: { name: string; scopes: ShortcutScope[]; expiresDays: number },
  now: Date,
): { token: string; item: ShortcutToken } {
  const nowIso = now.toISOString();
  if (countActiveTokens(db, userId, nowIso) >= MAX_ACTIVE_TOKENS) {
    throw new AppError(409, 'CONFLICT', `${MAX_ACTIVE_TOKENS} jetons actifs au maximum : révoquez-en un d’abord.`, undefined, {
      key: 'shortcut_max_tokens',
      params: { max: MAX_ACTIVE_TOKENS },
    });
  }
  const token = `${TOKEN_PREFIX}${randomToken()}`;
  const scopes = SHORTCUT_SCOPES.filter((s) => input.scopes.includes(s));
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO shortcut_tokens (user_id, name, token_hash, prefix, scopes, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    userId,
    input.name,
    sha256Hex(token),
    token.slice(0, 8),
    JSON.stringify(scopes),
    nowIso,
    new Date(now.getTime() + input.expiresDays * DAY_MS).toISOString(),
  );
  const row = get<TokenRow>(db, `SELECT ${COLUMNS} FROM shortcut_tokens WHERE id = ?`, lastInsertRowid)!;
  return { token, item: toToken(row, nowIso) };
}

/** Révoque un jeton du compte (404 s'il n'existe pas ou appartient à un autre compte). */
export function revokeShortcutToken(db: Db, userId: number, id: number, nowIso: string): { item: ShortcutToken; changed: boolean } {
  const row = get<TokenRow>(db, `SELECT ${COLUMNS} FROM shortcut_tokens WHERE id = ? AND user_id = ?`, id, userId);
  if (!row) throw notFound('Jeton introuvable.');
  if (!row.revoked_at) run(db, 'UPDATE shortcut_tokens SET revoked_at = ? WHERE id = ? AND user_id = ?', nowIso, id, userId);
  return { item: toToken({ ...row, revoked_at: row.revoked_at ?? nowIso }, nowIso), changed: !row.revoked_at };
}

export interface TokenAuth {
  tokenId: number;
  userId: number;
  scopes: ShortcutScope[];
  locale: string | null;
}

/**
 * Jeton valide (format, non révoqué, non expiré, compte actif, consentement à jour) → identité ; sinon null.
 * Le `user_id` vient toujours du jeton, jamais de la requête.
 */
export function authenticateShortcutToken(db: Db, token: string, now: Date, legalVersion: string): TokenAuth | null {
  if (!TOKEN_RE.test(token)) return null;
  const nowIso = now.toISOString();
  const row = get<TokenRow & { status: string; consent_version: string | null; locale: string | null }>(
    db,
    `SELECT t.id, t.user_id, t.scopes, t.expires_at, t.revoked_at, u.status, u.consent_version, p.locale
       FROM shortcut_tokens t JOIN users u ON u.id = t.user_id LEFT JOIN user_preferences p ON p.user_id = u.id
      WHERE t.token_hash = ?`,
    sha256Hex(token),
  );
  if (!row || row.revoked_at !== null || row.expires_at <= nowIso) return null;
  if (row.status === 'disabled' || row.consent_version !== legalVersion) return null;
  return { tokenId: row.id, userId: row.user_id, scopes: parseScopes(row.scopes), locale: row.locale };
}

/**
 * Révoque tous les jetons actifs du compte (changement ou réinitialisation du mot de passe : un jeton créé par une
 * personne qui connaissait l'ancien mot de passe ne doit pas survivre à la reprise du compte). Renvoie le nombre révoqué.
 */
export function revokeAllShortcutTokens(db: Db, userId: number, nowIso: string): number {
  return run(db, 'UPDATE shortcut_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', nowIso, userId).changes;
}

export function markTokenUsed(db: Db, tokenId: number, nowIso: string): void {
  run(db, 'UPDATE shortcut_tokens SET last_used_at = ?, use_count = use_count + 1 WHERE id = ?', nowIso, tokenId);
}
