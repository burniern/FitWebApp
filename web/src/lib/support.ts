/** Dons et statut « Soutien » (remerciement discrétionnaire, docs/LANCEMENT_PUBLIC.md). */
import type { AuthUser, DonationSource, DonationStatus, PublicConfig, SupportOverview } from '@shared/types';
import { safeExternalUrl } from './batch';
import { formatDay } from './datetime';
import { getFormatLocale } from './format';
import i18n, { lazyTexts } from '../i18n';

export type DonationLink = PublicConfig['donation_links'][number];

export const DONATION_KIND_LABELS: Record<DonationLink['kind'], string> = lazyTexts(() => ({
  twint: i18n.t('profile:support.kinds.twint'),
  paypal: i18n.t('profile:support.kinds.paypal'),
  stripe: i18n.t('profile:support.kinds.stripe'),
}));

/** Liens de dons affichables : https uniquement (sinon ignorés). */
export function safeDonationLinks(links: ReadonlyArray<DonationLink> | null | undefined): Array<DonationLink & { href: string }> {
  const out: Array<DonationLink & { href: string }> = [];
  for (const l of links ?? []) {
    const href = safeExternalUrl(l.url);
    if (href) out.push({ ...l, href });
  }
  return out;
}

/** Statut « Soutien » actif (date future). */
export function isSupporter(user: Pick<AuthUser, 'supporter_until'> | null | undefined, now: number = Date.now()): boolean {
  if (!user?.supporter_until) return false;
  const t = Date.parse(user.supporter_until);
  return Number.isFinite(t) && t > now;
}

/** Textes de la page Soutenir (langue courante ; le composant doit appeler `useTranslation`). */
export const SUPPORT_TEXTS = lazyTexts(() => ({
  title: i18n.t('profile:support.title'),
  headline: i18n.t('profile:support.headline'),
  intro: i18n.t('profile:support.intro'),
  thanks: i18n.t('profile:support.thanks'),
  noLinks: i18n.t('profile:support.noLinks'),
  status: (until: string) => i18n.t('profile:support.status', { date: formatDay(until) }),
  statusThanks: i18n.t('profile:support.statusThanks'),
  external: i18n.t('profile:support.external'),
  profileCardTitle: i18n.t('profile:support.profileCardTitle'),
  profileCardText: (until: string) => i18n.t('profile:support.profileCardText', { date: formatDay(until) }),
  profileCardClose: i18n.t('profile:support.profileCardClose'),
  manual: i18n.t('profile:support.manual'),
  mention: (username: string) => i18n.t('profile:support.mention', { username: `@${username}` }),
  stripeAuto: i18n.t('profile:support.stripe.auto'),
  stripeError: i18n.t('profile:support.stripe.error'),
  twintQr: i18n.t('profile:support.twint.qr'),
  twintInstructions: i18n.t('profile:support.twint.instructions'),
}));

/** Textes de « Mon soutien » (langue courante). */
export const MY_SUPPORT_TEXTS = lazyTexts(() => ({
  title: i18n.t('profile:support.mine.title'),
  link: i18n.t('profile:support.mine.link'),
  active: (until: string) => i18n.t('profile:support.mine.active', { date: formatDay(until) }),
  expired: (until: string) => i18n.t('profile:support.mine.expired', { date: formatDay(until) }),
  none: i18n.t('profile:support.mine.none'),
  duration: (months: number) => i18n.t('profile:support.mine.duration', { count: months }),
  history: i18n.t('profile:support.mine.history'),
  empty: i18n.t('profile:support.mine.empty'),
  legacy: i18n.t('profile:support.mine.legacy'),
  until: (until: string) => i18n.t('profile:support.mine.until', { date: formatDay(until) }),
  donate: i18n.t('profile:support.mine.donate'),
}));

export const DONATION_STATUS_LABELS: Record<DonationStatus, string> = lazyTexts(() => ({
  completed: i18n.t('profile:support.mine.statuses.completed'),
  refunded: i18n.t('profile:support.mine.statuses.refunded'),
  cancelled: i18n.t('profile:support.mine.statuses.cancelled'),
}));

export const DONATION_SOURCE_LABELS: Record<DonationSource, string> = lazyTexts(() => ({
  stripe: i18n.t('profile:support.mine.sources.stripe'),
  twint: i18n.t('profile:support.mine.sources.twint'),
  paypal: i18n.t('profile:support.mine.sources.paypal'),
  manual: i18n.t('profile:support.mine.sources.manual'),
}));

/** Montant en centimes dans la devise du don, au format de l'utilisateur (null : montant inconnu). */
export function formatMoney(cents: number | null, currency: string): string | null {
  if (cents === null) return null;
  try {
    return new Intl.NumberFormat(getFormatLocale(), { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** Montant en CHF (transparence des coûts), sans décimales au-delà de 100 CHF. */
export function formatChf(n: number): string {
  return new Intl.NumberFormat(getFormatLocale(), {
    style: 'currency',
    currency: 'CHF',
    minimumFractionDigits: n >= 100 ? 0 : 2,
    maximumFractionDigits: n >= 100 ? 0 : 2,
  }).format(n);
}

export type SupporterState = 'active' | 'expired' | 'none';

/** État du statut « Soutien » d'après sa date de fin. */
export function supporterState(until: string | null | undefined, now: number = Date.now()): SupporterState {
  if (!until) return 'none';
  const t = Date.parse(until);
  if (!Number.isFinite(t)) return 'none';
  return t > now ? 'active' : 'expired';
}

/** Détail de la ligne « Mon soutien » du profil. */
export function supportRowDetail(until: string | null | undefined, now: number = Date.now()): string {
  const state = supporterState(until, now);
  if (state === 'active') return i18n.t('profile:support.mine.detailActive', { date: formatDay(until!) });
  if (state === 'expired') return i18n.t('profile:support.mine.detailExpired', { date: formatDay(until!) });
  return i18n.t('profile:support.mine.detailNone');
}

/** Part des coûts du mois couverte par les dons (0..1, 1 si aucun coût). */
export function coverageRatio(costs: SupportOverview['costs']): number {
  if (costs.total_chf <= 0) return costs.covered_chf > 0 ? 1 : 0;
  return Math.max(0, Math.min(1, costs.covered_chf / costs.total_chf));
}

/** Libellé du mois « YYYY-MM » dans la langue de l'utilisateur (« décembre 2026 »). */
export function formatMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat(getFormatLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
}

/** Rappel discret : 14 jours avant la fin d'un statut actif. */
export const REMINDER_DAYS = 14;

/** Le rappel avant expiration doit-il être affiché (préférence `donation_prompts`, statut actif, < 14 jours) ? */
export function shouldShowExpiryReminder(until: string | null | undefined, prompts: boolean, now: number = Date.now()): boolean {
  if (!prompts || supporterState(until, now) !== 'active') return false;
  return Date.parse(until!) - now <= REMINDER_DAYS * 24 * 60 * 60 * 1000;
}

const REMINDER_KEY = 'fw-supporter-reminder-dismissed';

export function isReminderDismissed(until: string): boolean {
  try {
    return localStorage.getItem(REMINDER_KEY) === until;
  } catch {
    return false;
  }
}

export function dismissReminder(until: string): void {
  try {
    localStorage.setItem(REMINDER_KEY, until);
  } catch {
    // stockage indisponible : le rappel réapparaîtra
  }
}

const DISMISS_KEY = 'fw-supporter-thanks-dismissed';

/** La carte de remerciement est masquée pour cette période de soutien (une nouvelle période la réaffiche). */
export function isThanksDismissed(until: string): boolean {
  try {
    return localStorage.getItem(DISMISS_KEY) === until;
  } catch {
    return false;
  }
}

export function dismissThanks(until: string): void {
  try {
    localStorage.setItem(DISMISS_KEY, until);
  } catch {
    // stockage indisponible : la carte réapparaîtra
  }
}
