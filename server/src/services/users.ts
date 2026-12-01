/** Comptes utilisateurs : création, lecture, construction de `MeResponse`. */
import type { AuthUser, MeResponse, UserRole, UserStatus } from '../../../shared/types';
import { get, run, transaction, type Db } from '../db/index';
import type { AppDeps } from '../types';
import { aiDailyLimitFor, aiUsedToday } from './aiQuota';
import { seedDefaultReminders } from './reminders';

/** Utilisateur n° 1 : créé par la migration 006, propriétaire des données de l'installation mono-utilisateur. */
export const LEGACY_USER_ID = 1;

/** Durée du « mode sensible » après une réauthentification (docs/SECURITE.md §3). */
export const REAUTH_WINDOW_MS = 10 * 60 * 1000;

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  password_hash: string | null;
  totp_secret_enc: string | null;
  totp_last_step: number | null;
  access_email: string | null;
  ai_daily_limit: number | null;
  status: UserStatus;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

export function getUserRow(db: Db, id: number): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', id);
}

export interface NewUser {
  username: string;
  display_name?: string;
  role?: UserRole;
  status?: UserStatus;
  password_hash?: string | null;
}

/**
 * Crée un utilisateur (validation des formats à la charge de l'appelant) et, sauf `withDefaultReminders: false`,
 * ses rappels par défaut (désactivés). Le nom d'utilisateur est unique sans tenir compte de la casse (contrainte SQL).
 */
export function createUser(db: Db, u: NewUser, nowIso: string, opts: { withDefaultReminders?: boolean } = {}): number {
  return transaction(db, () => {
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO users (username, display_name, role, password_hash, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      u.username,
      u.display_name ?? u.username,
      u.role ?? 'user',
      u.password_hash ?? null,
      u.status ?? 'active',
      nowIso,
      nowIso,
    );
    if (opts.withDefaultReminders ?? true) seedDefaultReminders(db, lastInsertRowid);
    return lastInsertRowid;
  });
}

/** Vue publique d'un utilisateur (jamais de secret). Passkeys et codes de secours : tables à venir (phase 7). */
export function toAuthUser(u: UserRow): AuthUser {
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    role: u.role,
    has_password: u.password_hash !== null,
    totp_enabled: u.totp_secret_enc !== null,
    passkey_count: 0,
    recovery_codes_left: 0,
    created_at: u.created_at,
  };
}

/** GET /api/auth/me pour l'utilisateur et la session courants. */
export function buildMe(deps: AppDeps, userId: number, sessionId: string | null): MeResponse {
  const { db } = deps;
  const user = getUserRow(db, userId);
  if (!user) throw new Error(`Utilisateur ${userId} introuvable`);
  const session = sessionId
    ? get<{ restricted: number; reauth_at: string | null }>(
        db,
        'SELECT restricted, reauth_at FROM auth_sessions WHERE id = ? AND user_id = ?',
        sessionId,
        userId,
      )
    : undefined;
  const now = deps.now();
  const reauthUntil = session?.reauth_at ? Date.parse(session.reauth_at) + REAUTH_WINDOW_MS : NaN;
  const onboarded = get<{ onboarded: number }>(db, 'SELECT onboarded FROM profile WHERE user_id = ?', userId)?.onboarded === 1;
  return {
    authenticated: true,
    user: toAuthUser(user),
    onboarded,
    needs_2fa_setup: session?.restricted === 1,
    reauth_until: Number.isFinite(reauthUntil) && reauthUntil > now.getTime() ? new Date(reauthUntil).toISOString() : null,
    ai: {
      daily_limit: aiDailyLimitFor(db, userId, deps.config.aiDailyLimit),
      used_today: aiUsedToday(db, userId, now, deps.config.tz),
      enabled: deps.claude !== null,
    },
  };
}
