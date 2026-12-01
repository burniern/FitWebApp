/** Comptes utilisateurs : création, lecture, validation des noms, construction de `MeResponse`. */
import { z } from 'zod';
import type { AdminUser, AuthUser, MeResponse, UserRole, UserStatus } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import type { AppDeps } from '../types';
import { aiDailyLimitFor, aiUsedToday } from './aiQuota';
import { recoveryCodesLeft } from './recoveryCodes';
import { seedDefaultReminders } from './reminders';

/** Utilisateur n° 1 : créé par la migration 006, propriétaire des données de l'installation mono-utilisateur. */
export const LEGACY_USER_ID = 1;

/** Durée du « mode sensible » après une réauthentification (docs/SECURITE.md §3). */
export const REAUTH_WINDOW_MS = 10 * 60 * 1000;

// ───────────── Validation des noms ─────────────

export const USERNAME_RE = /^[a-z0-9._-]{3,32}$/;
/** Nom affiché : lettres, chiffres, espaces et - _ . ' ’ (ni balises, ni caractères de contrôle). */
export const DISPLAY_NAME_RE = /^[\p{L}\p{M}\p{N} _.'’-]{1,40}$/u;

export const usernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(USERNAME_RE, 'Nom d’utilisateur invalide : 3 à 32 caractères parmi a–z, 0–9, point, tiret et tiret bas.');

export const displayNameSchema = z
  .string()
  .trim()
  .regex(DISPLAY_NAME_RE, 'Nom affiché invalide : 1 à 40 caractères (lettres, chiffres, espaces et - _ . \').');

export const accessEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email('Adresse e-mail invalide.');

// ───────────── Lecture ─────────────

export interface UserRow {
  id: number;
  username: string;
  display_name: string;
  role: UserRole;
  password_hash: string | null;
  totp_secret_enc: string | null;
  totp_last_step: number | null;
  totp_pending_enc: string | null;
  totp_pending_at: string | null;
  webauthn_user_id: string | null;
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

export function getUserByUsername(db: Db, username: string): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE username = ?', username.trim().toLowerCase());
}

export const passkeyCount = (db: Db, userId: number): number =>
  get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', userId)!.n;

/** Au moins un second facteur configuré (passkey ou TOTP). */
export const hasSecondFactor = (db: Db, u: UserRow): boolean => u.totp_secret_enc !== null || passkeyCount(db, u.id) > 0;

/** Nombre d'administrateurs actifs (hors `exceptId`). */
export function activeAdminCount(db: Db, exceptId?: number): number {
  return get<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND status = 'active' AND id <> ?",
    exceptId ?? -1,
  )!.n;
}

// ───────────── Création ─────────────

export interface NewUser {
  username: string;
  display_name?: string;
  role?: UserRole;
  status?: UserStatus;
  password_hash?: string | null;
  access_email?: string | null;
}

/**
 * Crée un utilisateur (validation des formats à la charge de l'appelant) et, sauf `withDefaultReminders: false`,
 * ses rappels par défaut (désactivés). Le nom d'utilisateur est unique sans tenir compte de la casse (contrainte SQL).
 */
export function createUser(db: Db, u: NewUser, nowIso: string, opts: { withDefaultReminders?: boolean } = {}): number {
  return transaction(db, () => {
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO users (username, display_name, role, password_hash, access_email, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      u.username,
      u.display_name ?? u.username,
      u.role ?? 'user',
      u.password_hash ?? null,
      u.access_email ?? null,
      u.status ?? 'active',
      nowIso,
      nowIso,
    );
    if (opts.withDefaultReminders ?? true) seedDefaultReminders(db, lastInsertRowid);
    return lastInsertRowid;
  });
}

/** Un compte `pending` qui a configuré sa 2FA devient `active`. */
export function activateIfReady(db: Db, userId: number, nowIso: string): void {
  const u = getUserRow(db, userId);
  if (u && u.status === 'pending' && hasSecondFactor(db, u)) {
    run(db, "UPDATE users SET status = 'active', updated_at = ? WHERE id = ?", nowIso, userId);
  }
}

// ───────────── Vues ─────────────

/** Vue publique d'un utilisateur (jamais de secret). */
export function toAuthUser(db: Db, u: UserRow): AuthUser {
  return {
    id: u.id,
    username: u.username,
    display_name: u.display_name,
    role: u.role,
    has_password: u.password_hash !== null,
    totp_enabled: u.totp_secret_enc !== null,
    passkey_count: passkeyCount(db, u.id),
    recovery_codes_left: recoveryCodesLeft(db, u.id),
    created_at: u.created_at,
  };
}

export function toAdminUser(deps: AppDeps, u: UserRow): AdminUser {
  return {
    ...toAuthUser(deps.db, u),
    status: u.status,
    last_login_at: u.last_login_at,
    ai_daily_limit: u.ai_daily_limit,
    ai_used_today: aiUsedToday(deps.db, u.id, deps.now(), deps.config.tz),
    access_email: u.access_email,
  };
}

export function listUsers(db: Db): UserRow[] {
  return all<UserRow>(db, 'SELECT * FROM users ORDER BY id');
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
    user: toAuthUser(db, user),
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
