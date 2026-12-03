/** Comptes utilisateurs : création, lecture, validation des noms, construction de `MeResponse`. */
import { z } from 'zod';
import type { AdminUser, AppLocale, AuthUser, MeResponse, ThemePreference, UserRole, UserStatus } from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import type { AppDeps } from '../types';
import { aiDailyLimitFor, aiFeatures, aiUsedToday } from './aiQuota';
import { canonicalEmail } from './emailAddress';
import { emailsEnabled } from './mailer';
import { getSettings } from './platformSettings';
import { defaultPreferences, getPreferences, savePreferences, userTimeZone } from './preferences';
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
  email: string | null;
  email_canonical: string | null;
  email_verified_at: string | null;
  birth_year: number | null;
  locale: string | null;
  consent_version: string | null;
  consent_at: string | null;
  health_consent_at: string | null;
  supporter_until: string | null;
}

export const isAdminRole = (role: UserRole): boolean => role === 'admin' || role === 'superadmin';

export function getUserRow(db: Db, id: number): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE id = ?', id);
}

export function getUserByUsername(db: Db, username: string): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE username = ?', username.trim().toLowerCase());
}

/** Compte dont l'adresse (forme canonique) correspond, quel que soit son statut. */
export function getUserByEmail(db: Db, email: string): UserRow | undefined {
  return get<UserRow>(db, 'SELECT * FROM users WHERE email_canonical = ?', canonicalEmail(email));
}

/** Connexion par e-mail (contient « @ ») ou par nom d'utilisateur. */
export function getUserByLogin(db: Db, login: string): UserRow | undefined {
  const v = login.trim().toLowerCase();
  if (v.includes('@')) return v.length <= 320 ? getUserByEmail(db, v) : undefined;
  return USERNAME_RE.test(v) ? getUserByUsername(db, v) : undefined;
}

export const passkeyCount = (db: Db, userId: number): number =>
  get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?', userId)!.n;

/** Au moins un second facteur configuré (passkey ou TOTP). */
export const hasSecondFactor = (db: Db, u: UserRow): boolean => u.totp_secret_enc !== null || passkeyCount(db, u.id) > 0;

/**
 * Configuration d'une 2FA exigée avant tout accès (session restreinte) :
 * - `admin` et `superadmin` : 2FA obligatoire (passkey ou TOTP) ;
 * - `user` : 2FA facultative ; seul un compte sans aucune méthode de connexion utilisable (ni mot de passe, ni
 *   passkey — inscription « passkey seule » pas encore terminée) est restreint.
 */
export function needsSecondFactorSetup(db: Db, u: UserRow): boolean {
  const passkeys = passkeyCount(db, u.id);
  if (isAdminRole(u.role)) return u.totp_secret_enc === null && passkeys === 0;
  return u.password_hash === null && passkeys === 0;
}

/** Nombre d'administrateurs actifs, super admins compris (hors `exceptId`). */
export function activeAdminCount(db: Db, exceptId?: number): number {
  return get<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM users WHERE role IN ('admin', 'superadmin') AND status = 'active' AND id <> ?",
    exceptId ?? -1,
  )!.n;
}

/** Nombre de super admins actifs (hors `exceptId`). */
export function activeSuperadminCount(db: Db, exceptId?: number): number {
  return get<{ n: number }>(
    db,
    "SELECT COUNT(*) AS n FROM users WHERE role = 'superadmin' AND status = 'active' AND id <> ?",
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
  /** Adresse normalisée (la forme canonique est calculée ici). */
  email?: string | null;
  email_verified_at?: string | null;
  birth_year?: number | null;
  locale?: string | null;
  /** Consentements donnés à la création (inscription) : version des CGU + horodatages. */
  consent_version?: string | null;
  health_consent?: boolean;
  /** Préférences initiales (langue, pays, fuseau, thème, confort) ; le reste prend les valeurs par défaut. */
  preferences?: { locale?: AppLocale; region?: string; timezone: string; theme?: ThemePreference; comfort?: boolean };
}

/**
 * Crée un utilisateur (validation des formats à la charge de l'appelant), ses préférences (défauts, fuseau
 * `preferences.timezone` ou Europe/Zurich) et, sauf `withDefaultReminders: false`, ses rappels par défaut (désactivés). Le nom d'utilisateur est unique sans tenir compte de la casse (contrainte SQL).
 */
export function createUser(db: Db, u: NewUser, nowIso: string, opts: { withDefaultReminders?: boolean } = {}): number {
  return transaction(db, () => {
    const { lastInsertRowid } = run(
      db,
      `INSERT INTO users (username, display_name, role, password_hash, access_email, status, created_at, updated_at,
         email, email_canonical, email_verified_at, birth_year, locale, consent_version, consent_at, health_consent_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      u.username,
      u.display_name ?? u.username,
      u.role ?? 'user',
      u.password_hash ?? null,
      u.access_email ?? null,
      u.status ?? 'active',
      nowIso,
      nowIso,
      u.email ?? null,
      u.email ? canonicalEmail(u.email) : null,
      u.email_verified_at ?? null,
      u.birth_year ?? null,
      u.locale ?? null,
      u.consent_version ?? null,
      u.consent_version ? nowIso : null,
      u.health_consent ? nowIso : null,
    );
    const prefs = defaultPreferences(u.preferences?.timezone ?? 'Europe/Zurich');
    savePreferences(
      db,
      lastInsertRowid,
      {
        ...prefs,
        locale: u.preferences?.locale ?? prefs.locale,
        region: u.preferences?.region ?? prefs.region,
        theme: u.preferences?.theme ?? prefs.theme,
        comfort: u.preferences?.comfort ?? prefs.comfort,
      },
      nowIso,
    );
    if (opts.withDefaultReminders ?? true) seedDefaultReminders(db, lastInsertRowid);
    return lastInsertRowid;
  });
}

/** Un compte `pending` qui n'a plus de 2FA à configurer (voir needsSecondFactorSetup) devient `active`. */
export function activateIfReady(db: Db, userId: number, nowIso: string): void {
  const u = getUserRow(db, userId);
  if (u && u.status === 'pending' && !needsSecondFactorSetup(db, u)) {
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
    email: u.email,
    email_verified: u.email !== null && u.email_verified_at !== null,
    supporter_until: u.supporter_until,
  };
}

export function toAdminUser(deps: AppDeps, u: UserRow): AdminUser {
  return {
    ...toAuthUser(deps.db, u),
    status: u.status,
    last_login_at: u.last_login_at,
    ai_daily_limit: u.ai_daily_limit,
    ai_used_today: aiUsedToday(deps.db, u.id, deps.now(), userTimeZone(deps.db, u.id, deps.config.tz)),
    access_email: u.access_email,
  };
}

/** Consentement à (re)demander : version des CGU acceptée différente de la version courante. */
export const needsConsent = (u: Pick<UserRow, 'consent_version'>, legalVersion: string): boolean => u.consent_version !== legalVersion;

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
    needs_2fa_setup: session?.restricted === 1 || (isAdminRole(user.role) && needsSecondFactorSetup(db, user)),
    reauth_until: Number.isFinite(reauthUntil) && reauthUntil > now.getTime() ? new Date(reauthUntil).toISOString() : null,
    ai: {
      daily_limit: aiDailyLimitFor(db, userId, deps.config.aiDailyLimit),
      used_today: aiUsedToday(db, userId, now, userTimeZone(db, userId, deps.config.tz)),
      enabled: deps.claude !== null && getSettings(db, deps.config).ai_enabled,
    },
    ai_features: aiFeatures(deps, userId),
    // Mode « e-mails désactivés » (sans RESEND_API_KEY) : aucune vérification exigée.
    needs_email_verification: emailsEnabled(deps.config) && user.email !== null && user.email_verified_at === null,
    needs_consent: needsConsent(user, deps.config.legalVersion),
    preferences: getPreferences(db, userId, deps.config.tz),
  };
}
