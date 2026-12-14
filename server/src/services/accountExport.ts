/**
 * Export JSON de toutes les données d'un utilisateur (docs/SECURITE.md §2), sans aucun secret (hachés de mot de
 * passe, secrets TOTP, codes de secours, clés publiques des passkeys, clés des abonnements push, jetons).
 * Un test vérifie que chaque table portant `user_id` est exportée ou explicitement exclue.
 */
import { all, type Db } from '../db/index';
import { listAudit } from './audit';
import { exportSocial } from './social';
import { getUserRow, toAuthUser } from './users';

/** Table → colonnes exportées (`*` : toutes). Filtrage systématique par `user_id`. */
export const EXPORTED_TABLES: Readonly<Record<string, string>> = {
  profile: '*',
  user_preferences: '*',
  nutrition_cycling: '*',
  day_types: '*',
  weights: '*',
  measurements: '*',
  foods: '*',
  user_food_stats: '*',
  diary_entries: '*',
  water_entries: '*',
  meal_favorites: '*',
  recipes: '*',
  exercises: '*',
  programs: '*',
  user_program_state: '*',
  workout_templates: '*',
  workouts: '*',
  workout_sets: '*',
  cardio_sessions: '*',
  wellbeing_settings: '*',
  wellbeing_days: '*',
  blood_pressure: '*',
  shortcut_tokens: 'id, name, prefix, scopes, created_at, expires_at, last_used_at, use_count, revoked_at',
  gym_locations: '*',
  gym_equipment: '*',
  exercise_equipment_link: '*',
  exercise_targets: '*',
  reminders: '*',
  scheduled_pushes: '*',
  ai_usage: '*',
  batch_library: '*',
  batch_plans: '*',
  batch_plan_recipes: '*',
  batch_slots: '*',
  batch_shopping: '*',
  batch_usage: '*',
  kitchen_settings: '*',
  fasts: '*',
  review_settings: '*',
  photo_corrections: '*',
  shopping_items: '*',
  push_subscriptions: 'id, endpoint, user_agent, created_at',
  donations: 'id, source, amount_cents, currency, donated_at, valid_until, status, created_at',
  passkeys: 'id, name, device_type, backed_up, created_at, last_used_at',
  auth_sessions: 'public_id, created_at, last_seen_at, expires_at, ip, user_agent, auth_method',
};

/** Tables à `user_id` non exportées, avec la raison. */
export const EXPORT_EXCLUDED: Readonly<Record<string, string>> = {
  recovery_codes: 'secrets (hachés)',
  reset_tokens: 'jetons à usage unique',
  webauthn_challenges: 'défis temporaires',
  login_tickets: 'tickets temporaires',
  email_tokens: 'jetons à usage unique (liens envoyés par e-mail)',
  audit_log: 'exporté séparément (journal de sécurité)',
  donation_refs: 'références opaques temporaires des liens de don (hachées)',
  social_profiles: 'exporté dans la section « social » (sans identifiant public)',
  blocks: 'exporté dans la section « social » (pseudos seulement)',
  group_members: 'exporté dans la section « social »',
  challenge_participants: 'exporté dans la section « social »',
  social_rate: 'compteurs techniques de limitation de débit',
};

function parseJsonColumns(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'string' && /^[[{]/.test(v)) {
      try {
        out[k] = JSON.parse(v);
        continue;
      } catch {
        /* texte ordinaire */
      }
    }
    out[k] = v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v;
  }
  return out;
}

export function exportAccount(db: Db, userId: number, now: Date, version: string): Record<string, unknown> {
  const user = getUserRow(db, userId);
  if (!user) throw new Error(`Utilisateur ${userId} introuvable`);
  const data: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(EXPORTED_TABLES)) {
    data[table] = all<Record<string, unknown>>(db, `SELECT ${columns} FROM ${table} WHERE user_id = ?`, userId).map(parseJsonColumns);
  }
  return {
    format: 'fitwebapp-export',
    version: 1,
    app_version: version,
    exported_at: now.toISOString(),
    units: { mass: 'g/kg', volume: 'ml', energy: 'kcal', length: 'cm', distance: 'm', duration: 's' },
    account: {
      ...toAuthUser(db, user),
      status: user.status,
      access_email: user.access_email,
      ai_daily_limit: user.ai_daily_limit,
      last_login_at: user.last_login_at,
      updated_at: user.updated_at,
      email_verified_at: user.email_verified_at,
      birth_year: user.birth_year,
      locale: user.locale,
      consent_version: user.consent_version,
      consent_at: user.consent_at,
      health_consent_at: user.health_consent_at,
    },
    data,
    // Phase 22 : liens sociaux et partages du compte, sans aucune donnée des autres comptes (pseudos seulement).
    social: exportSocial(db, userId),
    audit: listAudit(db, { userId, limit: 10_000 }),
  };
}
