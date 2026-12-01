/**
 * Quota quotidien d'appels à l'API Claude, par utilisateur (docs/SECURITE.md §4).
 * Limite : `users.ai_daily_limit`, sinon `AI_DAILY_LIMIT` (défaut 40). Jour = date locale (config TZ).
 * Les appels réussis sont comptés dans `ai_usage` ; les appels en cours sont comptés en mémoire pour que des
 * requêtes simultanées ne dépassent pas la limite.
 */
import { all, get, type Db } from '../db/index';
import { AppError } from '../errors';
import type { AppDeps } from '../types';
import { audit } from './audit';
import { localDate } from './dates';

export function aiDailyLimitFor(db: Db, userId: number, defaultLimit: number): number {
  const row = get<{ ai_daily_limit: number | null }>(db, 'SELECT ai_daily_limit FROM users WHERE id = ?', userId);
  return row?.ai_daily_limit ?? defaultLimit;
}

/** Appels IA enregistrés aujourd'hui (date locale) pour l'utilisateur. */
export function aiUsedToday(db: Db, userId: number, now: Date, tz: string): number {
  const today = localDate(now, tz);
  // Fenêtre large (48 h) puis filtrage exact sur la date locale (fuseaux, changement d'heure).
  const since = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
  const rows = all<{ created_at: string }>(
    db,
    'SELECT created_at FROM ai_usage WHERE user_id = ? AND created_at >= ?',
    userId,
    since,
  );
  return rows.filter((r) => {
    const d = new Date(r.created_at);
    return !Number.isNaN(d.getTime()) && localDate(d, tz) === today;
  }).length;
}

export interface AiQuotaDeps {
  db: Db;
  now: () => Date;
  tz: string;
  defaultLimit: number;
}

/** Dépendances du quota à partir de celles de l'application. */
export function aiQuotaDeps(deps: AppDeps): AiQuotaDeps {
  return { db: deps.db, now: deps.now, tz: deps.config.tz, defaultLimit: deps.config.aiDailyLimit };
}

/** Journal d'audit : un événement `ai_quota_exceeded` au plus par utilisateur et par jour (date locale). */
function auditQuotaExceeded(deps: AiQuotaDeps, userId: number, limit: number): void {
  const now = deps.now();
  const last = get<{ at: string }>(
    deps.db,
    "SELECT at FROM audit_log WHERE event = 'ai_quota_exceeded' AND user_id = ? ORDER BY id DESC LIMIT 1",
    userId,
  );
  if (last && localDate(new Date(last.at), deps.tz) === localDate(now, deps.tz)) return;
  audit(deps.db, now, { event: 'ai_quota_exceeded', userId, details: { limit } });
}

const inFlight = new WeakMap<Db, Map<number, number>>();

export const aiQuotaError = (limit: number) =>
  new AppError(429, 'AI_QUOTA', `Quota quotidien d’analyses IA atteint (${limit}/jour).`);

/**
 * Exécute `fn` (qui appelle Claude) si le quota du jour le permet, sinon lève 429 AI_QUOTA.
 * À appeler juste avant l'appel à Claude (après validation des entrées).
 */
export async function withAiQuota<T>(deps: AiQuotaDeps, userId: number, fn: () => Promise<T>): Promise<T> {
  let byUser = inFlight.get(deps.db);
  if (!byUser) {
    byUser = new Map();
    inFlight.set(deps.db, byUser);
  }
  const limit = aiDailyLimitFor(deps.db, userId, deps.defaultLimit);
  const pending = byUser.get(userId) ?? 0;
  if (aiUsedToday(deps.db, userId, deps.now(), deps.tz) + pending >= limit) {
    auditQuotaExceeded(deps, userId, limit);
    throw aiQuotaError(limit);
  }
  byUser.set(userId, pending + 1);
  try {
    return await fn();
  } finally {
    const n = (byUser.get(userId) ?? 1) - 1;
    if (n > 0) byUser.set(userId, n);
    else byUser.delete(userId);
  }
}
