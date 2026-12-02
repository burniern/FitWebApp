/** Dons et statut « Soutien » (remerciement discrétionnaire, docs/LANCEMENT_PUBLIC.md). */
import type { AuthUser, PublicConfig } from '@shared/types';
import { safeExternalUrl } from './batch';
import { formatDay } from './datetime';

export type DonationLink = PublicConfig['donation_links'][number];

export const DONATION_KIND_LABELS: Record<DonationLink['kind'], string> = {
  twint: 'TWINT',
  paypal: 'PayPal',
  stripe: 'Carte bancaire (Stripe)',
};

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

export const SUPPORT_TEXTS = {
  title: 'Soutenir l’app',
  headline: 'Gratuit pour tous, sans publicité, grâce aux dons.',
  intro:
    'FitWebApp est portée par une association. Vos dons paient l’hébergement, les e-mails et l’assistant IA, pour que l’app reste gratuite pour tout le monde.',
  thanks:
    'Remerciement discrétionnaire : les personnes qui soutiennent l’app reçoivent généralement plus d’analyses IA pendant environ 3 mois, sans garantie.',
  noLinks: 'Les moyens de don seront bientôt disponibles. Merci de votre patience !',
  status: (until: string) => `Soutien jusqu’au ${formatDay(until)}`,
  statusThanks: 'Merci pour votre soutien !',
  external: 'S’ouvre sur le site du prestataire de paiement.',
  profileCardTitle: 'Merci pour votre soutien !',
  profileCardText: (until: string) => `Votre statut « Soutien » est actif jusqu’au ${formatDay(until)}.`,
  profileCardClose: 'Fermer le message de remerciement',
  manual: 'Votre statut est mis à jour à la main après réception du don : cela peut prendre quelques jours.',
} as const;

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
