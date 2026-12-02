/**
 * Limitation des échecs d'authentification, persistée en base (table `auth_failures`, docs/SECURITE.md §3) :
 * - par IP : 5 échecs / 15 min (IPv6 : par préfixe /64) ;
 * - par compte (nom saisi, qu'il existe ou non : aucune énumération) : délai progressif après 5 échecs
 *   (1 s, 2 s, 4 s… plafonné à 15 min), levé par une connexion réussie ;
 * - global : 50 échecs / 15 min toutes IP confondues.
 * `kind` sépare les familles : 'login' (mot de passe, TOTP, réauthentification), 'token' (invitations, réinitialisations).
 */
import { createHash } from 'node:crypto';
import { get, run, type Db } from '../db/index';
import { AppError } from '../errors';
import { ipPrefix } from './emailAddress';

export type FailureKind = 'login' | 'token';

export const IP_MAX_FAILURES = 5;
export const GLOBAL_MAX_FAILURES = 50;
export const WINDOW_MS = 15 * 60 * 1000;
export const ACCOUNT_FREE_FAILURES = 5;
export const ACCOUNT_MAX_DELAY_MS = 15 * 60 * 1000;
/** Les échecs par compte sont oubliés après 24 h. */
const ACCOUNT_MEMORY_MS = 24 * 60 * 60 * 1000;

export interface LimitKey {
  kind: FailureKind;
  ip: string;
  /** Nom d'utilisateur saisi (normalisé), si applicable. */
  account?: string | null;
}

/** Identifiant de compte normalisé ; au-delà de 64 caractères (adresse longue), empreinte (aucune collision par troncature). */
const normAccount = (a: string | null | undefined): string | null => {
  if (!a) return null;
  const v = a.trim().toLowerCase();
  return v.length <= 64 ? v : `h:${createHash('sha256').update(v).digest('hex').slice(0, 62)}`;
};

/**
 * Clé « IP » de la limitation : IPv4 complète, IPv6 ramenée à son /64 (un client IPv6 dispose de tout un /64 et
 * pourrait sinon changer d'adresse à chaque essai).
 */
const ipKey = (ip: string): string => ipPrefix(ip);

/** Secondes d'attente avant une nouvelle tentative (0 : autorisé). */
export function retryAfterS(db: Db, now: Date, k: LimitKey): number {
  const t = now.getTime();
  const since = new Date(t - WINDOW_MS).toISOString();
  let waitMs = 0;

  const byIp = get<{ n: number; oldest: string | null }>(
    db,
    `SELECT COUNT(*) AS n, MIN(at) AS oldest FROM (
       SELECT at FROM auth_failures WHERE kind = ? AND ip = ? AND at > ? ORDER BY at DESC LIMIT ?)`,
    k.kind,
    ipKey(k.ip),
    since,
    IP_MAX_FAILURES,
  )!;
  if (byIp.n >= IP_MAX_FAILURES && byIp.oldest) waitMs = Math.max(waitMs, Date.parse(byIp.oldest) + WINDOW_MS - t);

  const global = get<{ n: number; oldest: string | null }>(
    db,
    `SELECT COUNT(*) AS n, MIN(at) AS oldest FROM (
       SELECT at FROM auth_failures WHERE kind = ? AND at > ? ORDER BY at DESC LIMIT ?)`,
    k.kind,
    since,
    GLOBAL_MAX_FAILURES,
  )!;
  if (global.n >= GLOBAL_MAX_FAILURES && global.oldest) waitMs = Math.max(waitMs, Date.parse(global.oldest) + WINDOW_MS - t);

  const account = normAccount(k.account);
  if (account) {
    const row = get<{ n: number; last: string | null }>(
      db,
      'SELECT COUNT(*) AS n, MAX(at) AS last FROM auth_failures WHERE kind = ? AND account = ? AND at > ?',
      k.kind,
      account,
      new Date(t - ACCOUNT_MEMORY_MS).toISOString(),
    )!;
    if (row.n >= ACCOUNT_FREE_FAILURES && row.last) {
      const delay = Math.min(1000 * 2 ** (row.n - ACCOUNT_FREE_FAILURES), ACCOUNT_MAX_DELAY_MS);
      waitMs = Math.max(waitMs, Date.parse(row.last) + delay - t);
    }
  }
  return waitMs > 0 ? Math.max(1, Math.ceil(waitMs / 1000)) : 0;
}

/** Erreur 429 en français ; l'appelant pose l'en-tête Retry-After. */
export function rateLimitedError(seconds: number): AppError {
  const text =
    seconds < 60
      ? `${seconds} seconde${seconds > 1 ? 's' : ''}`
      : `${Math.ceil(seconds / 60)} minute${Math.ceil(seconds / 60) > 1 ? 's' : ''}`;
  return new AppError(429, 'RATE_LIMITED', `Trop de tentatives. Réessayez dans ${text}.`, { retry_after: seconds });
}

export function recordFailure(db: Db, now: Date, k: LimitKey): void {
  run(
    db,
    'INSERT INTO auth_failures (kind, ip, account, at) VALUES (?, ?, ?, ?)',
    k.kind,
    ipKey(k.ip),
    normAccount(k.account),
    now.toISOString(),
  );
}

/** Connexion réussie : lève le délai du compte (les échecs restent comptés par IP et globalement). */
export function clearAccountFailures(db: Db, kind: FailureKind, account: string): void {
  run(db, 'UPDATE auth_failures SET account = NULL WHERE kind = ? AND account = ?', kind, normAccount(account));
}

export function purgeFailures(db: Db, now: Date): void {
  run(db, 'DELETE FROM auth_failures WHERE at < ?', new Date(now.getTime() - ACCOUNT_MEMORY_MS).toISOString());
}
