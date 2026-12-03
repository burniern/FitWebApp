/** Dons et statut « Soutien » (remerciement discrétionnaire, docs/LANCEMENT_PUBLIC.md). */
import type { AuthUser, PublicConfig } from '@shared/types';
import { safeExternalUrl } from './batch';
import { formatDay } from './datetime';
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
}));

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
