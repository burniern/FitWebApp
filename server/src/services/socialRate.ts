/**
 * Limitation de débit des actions sociales (phase 22), persistée en base (table `social_rate`) : une recherche de
 * pseudo, une demande d'ami ou une invitation consommées ne reviennent pas après un redémarrage. Fenêtre glissante
 * par compte et par type d'action ; les entrées périmées du compte sont purgées à chaque passage.
 */
import { get, run, type Db } from '../db/index';
import { AppError } from '../errors';

export type SocialRateKind = 'search' | 'friend_request' | 'group_invite' | 'challenge' | 'share' | 'pseudo' | 'group';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Limites : nombre d'actions par fenêtre (docs/SOCIAL.md §Sécurité). */
export const SOCIAL_LIMITS: Readonly<Record<SocialRateKind, { max: number; windowMs: number }>> = {
  search: { max: 30, windowMs: HOUR },
  friend_request: { max: 20, windowMs: DAY },
  group_invite: { max: 40, windowMs: DAY },
  challenge: { max: 10, windowMs: DAY },
  share: { max: 10, windowMs: DAY },
  pseudo: { max: 10, windowMs: DAY },
  group: { max: 10, windowMs: DAY },
};

export const rateLimited = (retryAfterS: number) =>
  new AppError(429, 'RATE_LIMITED', 'Trop de requêtes. Réessayez plus tard.', { retry_after_s: retryAfterS });

/** Consomme une action ; lève 429 RATE_LIMITED si la limite est atteinte (rien n'est alors consommé). */
export function consumeSocialRate(db: Db, userId: number, kind: SocialRateKind, now: Date): void {
  const { max, windowMs } = SOCIAL_LIMITS[kind];
  const since = new Date(now.getTime() - windowMs).toISOString();
  run(db, 'DELETE FROM social_rate WHERE user_id = ? AND kind = ? AND at <= ?', userId, kind, since);
  const row = get<{ n: number; oldest: string | null }>(
    db,
    'SELECT COUNT(*) AS n, MIN(at) AS oldest FROM social_rate WHERE user_id = ? AND kind = ?',
    userId,
    kind,
  )!;
  if (row.n >= max) {
    const wait = row.oldest ? Math.max(1, Math.ceil((Date.parse(row.oldest) + windowMs - now.getTime()) / 1000)) : 60;
    throw rateLimited(wait);
  }
  run(db, 'INSERT INTO social_rate (user_id, kind, at) VALUES (?, ?, ?)', userId, kind, now.toISOString());
}
