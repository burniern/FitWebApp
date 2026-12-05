/** Super admin : logique d'affichage pure (statistiques agrégées, réglages, codes d'invitation). */
import type { AiFeature, AiTier, InviteCodeInfo, PlatformHealthKey, PlatformSettings, PlatformStats } from '@shared/types';
import { safeExternalUrl } from './batch';
import { getFormatLocale } from './format';
import i18n, { lazyTexts } from '../i18n';

/** Formateurs dans la locale de l'utilisateur (créés à chaque appel : la langue peut changer). */
const fmt = (options: Intl.NumberFormatOptions) => ({ format: (n: number) => new Intl.NumberFormat(getFormatLocale(), options).format(n) });
export const nfCHF = fmt({ style: 'currency', currency: 'CHF', minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const nfInt = fmt({ maximumFractionDigits: 0 });
export const nfOne = fmt({ maximumFractionDigits: 1 });

export const TIER_LABELS: Record<AiTier, string> = lazyTexts(() => ({
  free: i18n.t('admin:super.tiers.free'),
  supporter: i18n.t('admin:super.tiers.supporter'),
}));
export const FEATURE_LABELS: Record<AiFeature, string> = lazyTexts(() => ({
  photo: i18n.t('admin:super.features.photo'),
  program: i18n.t('admin:super.features.program'),
}));
export const PERIOD_LABELS: Record<'day' | 'week' | 'month', string> = lazyTexts(() => ({
  day: i18n.t('admin:super.periods.day'),
  week: i18n.t('admin:super.periods.week'),
  month: i18n.t('admin:super.periods.month'),
}));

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
    return i18n.t('admin:super.validation.budget', { max: nfInt.format(10_000) });
  }
  for (const tier of Object.keys(s.quotas) as AiTier[]) {
    for (const feature of Object.keys(s.quotas[tier]) as AiFeature[]) {
      const q = s.quotas[tier][feature];
      if (!Number.isInteger(q.limit) || q.limit < 0 || q.limit > 1000) {
        return i18n.t('admin:super.validation.quota', { tier: TIER_LABELS[tier], feature: FEATURE_LABELS[feature] });
      }
    }
  }
  if (!Number.isInteger(s.supporter_months) || s.supporter_months < 1 || s.supporter_months > 24) {
    return i18n.t('admin:super.validation.supporterMonths');
  }
  if (!Number.isFinite(s.hosting_cost_chf) || s.hosting_cost_chf < 0 || s.hosting_cost_chf > 100_000) {
    return i18n.t('admin:super.validation.hostingCost', { max: nfInt.format(100_000) });
  }
  for (const l of s.donation_links) {
    if (!l.label.trim()) return i18n.t('admin:super.validation.linkLabel');
    if (!safeExternalUrl(l.url)) return i18n.t('admin:super.validation.linkUrl', { label: l.label });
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

export const INVITE_CODE_STATUS_LABELS: Record<InviteCodeStatus, string> = lazyTexts(() => ({
  active: i18n.t('admin:super.codeStatus.active'),
  used_up: i18n.t('admin:super.codeStatus.used_up'),
  expired: i18n.t('admin:super.codeStatus.expired'),
  revoked: i18n.t('admin:super.codeStatus.revoked'),
}));

/** Libellés des services du bloc « Configuration » (clés inconnues affichées telles quelles). */
export const HEALTH_LABELS: Record<PlatformHealthKey, string> = lazyTexts(() => ({
  emails: i18n.t('admin:super.health.emails'),
  turnstile: i18n.t('admin:super.health.turnstile'),
  donations: i18n.t('admin:super.health.donations'),
  ai: i18n.t('admin:super.health.ai'),
  backups: i18n.t('admin:super.health.backups'),
  cloudflare_access: i18n.t('admin:super.health.cloudflare_access'),
}));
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
  if (key === 'cloudflare_access') return ok ? i18n.t('admin:super.badge.removed') : i18n.t('admin:super.badge.toRemove');
  return ok ? i18n.t('admin:super.badge.active') : i18n.t('admin:super.badge.toConfigure');
}

