/** Super admin : logique d'affichage pure (statistiques agrégées, réglages, codes d'invitation). */
import type { AiFeature, AiTier, InviteCodeInfo, PlatformHealthKey, PlatformSettings, PlatformStats } from '@shared/types';
import { safeExternalUrl } from './batch';

export const nfCHF = new Intl.NumberFormat('fr-CH', { style: 'currency', currency: 'CHF', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const nfInt = new Intl.NumberFormat('fr-CH', { maximumFractionDigits: 0 });
export const nfOne = new Intl.NumberFormat('fr-CH', { maximumFractionDigits: 1 });

export const TIER_LABELS: Record<AiTier, string> = { free: 'Gratuit', supporter: 'Soutien' };
export const FEATURE_LABELS: Record<AiFeature, string> = { photo: 'Analyse photo', program: 'Programme IA' };
export const PERIOD_LABELS: Record<'day' | 'week' | 'month', string> = { day: 'par jour', week: 'par semaine', month: 'par mois' };

/** Part du budget IA consommée (0 si budget nul), et niveau d'alerte de la jauge. */
export function budgetUsage(stats: Pick<PlatformStats, 'ai_cost_month_chf' | 'ai_budget_chf'>): {
  ratio: number;
  level: 'ok' | 'warn' | 'over';
} {
  const ratio = stats.ai_budget_chf > 0 ? Math.max(0, stats.ai_cost_month_chf / stats.ai_budget_chf) : 0;
  return { ratio, level: ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok' };
}

export const signupsTotal = (stats: Pick<PlatformStats, 'signups_by_day'>): number =>
  stats.signups_by_day.reduce((s, d) => s + d.count, 0);

/** Vérifie les réglages avant envoi ; message français ou null. */
export function validateSettings(s: PlatformSettings): string | null {
  if (!Number.isFinite(s.ai_monthly_budget_chf) || s.ai_monthly_budget_chf < 0 || s.ai_monthly_budget_chf > 10_000) {
    return 'Budget IA mensuel : entre 0 et 10 000 CHF.';
  }
  for (const tier of Object.keys(s.quotas) as AiTier[]) {
    for (const feature of Object.keys(s.quotas[tier]) as AiFeature[]) {
      const q = s.quotas[tier][feature];
      if (!Number.isInteger(q.limit) || q.limit < 0 || q.limit > 1000) {
        return `Quota ${TIER_LABELS[tier]} › ${FEATURE_LABELS[feature]} : nombre entier entre 0 et 1000.`;
      }
    }
  }
  for (const l of s.donation_links) {
    if (!l.label.trim()) return 'Chaque lien de don doit avoir un libellé.';
    if (!safeExternalUrl(l.url)) return `Lien de don « ${l.label} » : adresse https:// valide requise.`;
  }
  return null;
}

export type InviteCodeStatus = 'active' | 'used_up' | 'expired' | 'revoked';

export function inviteCodeStatus(c: InviteCodeInfo, now: number = Date.now()): InviteCodeStatus {
  if (c.revoked) return 'revoked';
  if (c.uses_left <= 0) return 'used_up';
  if (Date.parse(c.expires_at) <= now) return 'expired';
  return 'active';
}

export const INVITE_CODE_STATUS_LABELS: Record<InviteCodeStatus, string> = {
  active: 'Actif',
  used_up: 'Épuisé',
  expired: 'Expiré',
  revoked: 'Supprimé',
};

/** Libellés des services du bloc « Configuration » (clés inconnues affichées telles quelles). */
export const HEALTH_LABELS: Record<PlatformHealthKey, string> = {
  emails: 'E-mails',
  turnstile: 'Anti-robots (Turnstile)',
  donations: 'Dons',
  ai: 'IA',
  backups: 'Sauvegardes',
  cloudflare_access: 'Cloudflare Access',
};
export const HEALTH_ORDER: readonly PlatformHealthKey[] = ['emails', 'turnstile', 'donations', 'ai', 'backups', 'cloudflare_access'];

/** Entrées du bloc « Configuration » : ordre connu d'abord, puis les autres clés. */
export function healthEntries(h: Record<string, { ok: boolean; message: string }>): Array<{ key: string; label: string; ok: boolean; message: string }> {
  const keys = [...HEALTH_ORDER.filter((k) => k in h), ...Object.keys(h).filter((k) => !(HEALTH_ORDER as readonly string[]).includes(k))];
  return keys.map((k) => ({ key: k, label: (HEALTH_LABELS as Record<string, string>)[k] ?? k, ok: h[k]!.ok, message: h[k]!.message }));
}

/**
 * Texte du badge d'un service : « Actif » / « À configurer », sauf Cloudflare Access dont l'état correct est
 * « désactivé » (incompatible avec l'inscription libre).
 */
export function healthBadge(key: string, ok: boolean): string {
  if (key === 'cloudflare_access') return ok ? 'Retiré' : 'À retirer';
  return ok ? 'Actif' : 'À configurer';
}

/** Mois de soutien proposés (0 = retirer). */
export const SUPPORTER_MONTHS = [1, 3, 6, 12] as const;
