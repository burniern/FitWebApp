/**
 * Réglages de la plateforme (super admin) : mode d'inscription, coupures de l'IA, budget mensuel, quotas IA par
 * palier, liens de dons, durée du statut « Soutien » et coûts fixes mensuels (phase 15). Stockés en JSON dans `platform_settings` (une ligne par clé) ; valeurs initiales issues de
 * la configuration (variables d'environnement) tant qu'elles n'ont pas été modifiées.
 */
import { z } from 'zod';
import type { AiFeature, AiTier, PlatformSettings } from '../../../shared/types';
import type { Config } from '../config';
import { isHttpsUrl } from '../config';
import { all, run, transaction, type Db } from '../db/index';

export const AI_FEATURES: readonly AiFeature[] = ['photo', 'program'];
export const AI_TIERS: readonly AiTier[] = ['free', 'supporter'];

/** Quotas par défaut (docs/LANCEMENT_PUBLIC.md) : gratuit photo 3/semaine, programme 1/mois ; soutien 5/jour, 4/mois. */
export const DEFAULT_QUOTAS: PlatformSettings['quotas'] = {
  free: { photo: { limit: 3, period: 'week' }, program: { limit: 1, period: 'month' } },
  supporter: { photo: { limit: 5, period: 'day' }, program: { limit: 4, period: 'month' } },
};

export function defaultSettings(config: Config): PlatformSettings {
  return {
    signup_mode: config.signupModeDefault,
    ai_enabled: true,
    ai_free_enabled: true,
    ai_monthly_budget_chf: config.aiMonthlyBudgetChf,
    quotas: structuredClone(DEFAULT_QUOTAS),
    donation_links: config.donationLinks.map((l) => ({ ...l })),
    supporter_months: config.supporterMonthsDefault,
    hosting_cost_chf: 0,
  };
}

const quotaSchema = z
  .object({
    limit: z.number({ error: 'Quota : nombre entier attendu.' }).int('Quota : nombre entier attendu.').min(0, 'Quota : minimum 0.').max(1000, 'Quota : maximum 1000.'),
    period: z.enum(['day', 'week', 'month'], { error: 'Période : jour, semaine ou mois.' }),
  })
  .strict();
const tierSchema = z.object({ photo: quotaSchema, program: quotaSchema }).strict();

export const settingsSchema = z
  .object({
    signup_mode: z.enum(['open', 'invite_only'], { error: 'Mode d’inscription : « open » ou « invite_only ».' }),
    ai_enabled: z.boolean({ error: 'IA activée : booléen attendu.' }),
    ai_free_enabled: z.boolean({ error: 'IA gratuite activée : booléen attendu.' }),
    ai_monthly_budget_chf: z
      .number({ error: 'Budget : nombre attendu.' })
      .min(0, 'Budget : minimum 0 CHF.')
      .max(100000, 'Budget : maximum 100 000 CHF.')
      .refine(Number.isFinite),
    quotas: z.object({ free: tierSchema, supporter: tierSchema }).strict(),
    donation_links: z
      .array(
        z
          .object({
            kind: z.enum(['twint', 'paypal', 'stripe'], { error: 'Type de lien de don inconnu.' }),
            url: z.string().trim().refine(isHttpsUrl, 'Lien de don : adresse https attendue.'),
            label: z
              .string()
              .trim()
              .min(1, 'Libellé du lien obligatoire.')
              .max(60, 'Libellé du lien : 60 caractères au maximum.')
              .refine((s) => !/[<>]/.test(s), 'Libellé du lien : caractères < et > interdits.'),
          })
          .strict(),
      )
      .max(6, 'Six liens de dons au maximum.'),
    supporter_months: z
      .number({ error: 'Durée du statut « Soutien » : nombre entier de mois attendu.' })
      .int('Durée du statut « Soutien » : nombre entier de mois attendu.')
      .min(1, 'Durée du statut « Soutien » : 1 à 24 mois.')
      .max(24, 'Durée du statut « Soutien » : 1 à 24 mois.'),
    hosting_cost_chf: z
      .number({ error: 'Coûts mensuels : nombre attendu.' })
      .min(0, 'Coûts mensuels : minimum 0 CHF.')
      .max(100000, 'Coûts mensuels : maximum 100 000 CHF.')
      .refine(Number.isFinite),
  })
  .strict();

/**
 * Entrée de PUT /api/superadmin/settings : les réglages de la phase 15 sont facultatifs (valeur courante conservée),
 * pour rester compatible avec un client antérieur.
 */
export const settingsInputSchema = settingsSchema.extend({
  supporter_months: settingsSchema.shape.supporter_months.optional(),
  hosting_cost_chf: settingsSchema.shape.hosting_cost_chf.optional(),
});

const KEYS = Object.keys(settingsSchema.shape) as Array<keyof PlatformSettings>;

/** Réglages effectifs (valeurs enregistrées valides, sinon valeurs par défaut). */
export function getSettings(db: Db, config: Config): PlatformSettings {
  const base = defaultSettings(config);
  const rows = all<{ key: string; value: string }>(db, 'SELECT key, value FROM platform_settings');
  const merged: Record<string, unknown> = { ...base };
  for (const r of rows) {
    if (!KEYS.includes(r.key as keyof PlatformSettings)) continue;
    try {
      merged[r.key] = JSON.parse(r.value) as unknown;
    } catch {
      /* valeur illisible : défaut */
    }
  }
  const parsed = settingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : base;
}

export function saveSettings(db: Db, s: PlatformSettings, nowIso: string, by: number | null): void {
  transaction(db, () => {
    for (const k of KEYS) {
      run(
        db,
        `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
        k,
        JSON.stringify(s[k]),
        nowIso,
        by,
      );
    }
  });
}
