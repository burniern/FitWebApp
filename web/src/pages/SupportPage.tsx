import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { SupportOverview } from '@shared/types';
import { useMe } from '../api/hooks';
import { usePublicConfig } from '../api/public';
import { useStripeLink, useSupportOverview } from '../api/support';
import { Button, Card, ErrorState, PageHeader, Spinner, useToast, useWideLayout } from '../components';
import { QrCode } from '../components/account/QrCode';
import { IconChevronRight, IconExternal, IconHeart } from '../components/icons';
import { safeExternalUrl } from '../lib/batch';
import { cn } from '../lib/cn';
import { getFormatLocale } from '../lib/format';
import {
  coverageRatio,
  DONATION_KIND_LABELS,
  formatChf,
  formatMonth,
  MY_SUPPORT_TEXTS,
  safeDonationLinks,
  supporterState,
  SUPPORT_TEXTS,
  type DonationLink,
} from '../lib/support';

const DONATE_CLASS =
  'inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent active:bg-accent-fill/80';

/**
 * `/soutenir` : dons (TWINT, PayPal, Stripe) ouverts sur le site du prestataire, boutons affichés seulement s'ils sont
 * configurés. Stripe avec reconnaissance automatique : lien personnel (référence opaque) demandé au serveur, puis
 * navigation vers la page de paiement. Transparence des coûts du mois (agrégats anonymes).
 */
export function SupportPage() {
  useTranslation('profile');
  const config = usePublicConfig();
  const me = useMe();
  const overview = useSupportOverview();
  useWideLayout();
  const user = me.data?.user;
  const links = safeDonationLinks(config.data?.donation_links);
  const auto = config.data?.donations_auto === true;
  const manualKinds = links.some((l) => l.kind !== 'stripe' || !auto);
  const until = overview.data?.supporter_until ?? user?.supporter_until ?? null;
  const state = supporterState(until);

  return (
    <>
      <PageHeader title={SUPPORT_TEXTS.title} back />
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start" data-testid="support-page">
        <div className="flex flex-col gap-4">
          <Card>
            <div className="flex items-start gap-3">
              <span className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
                <IconHeart />
              </span>
              <div>
                <p className="text-lg font-semibold">{SUPPORT_TEXTS.headline}</p>
                <p className="mt-1 text-sm text-muted">{SUPPORT_TEXTS.intro}</p>
              </div>
            </div>
          </Card>

          {state === 'active' && until && (
            <p className="rounded-2xl border border-accent/40 bg-accent/10 p-4" data-testid="support-status">
              <span className="block font-semibold text-accent">{SUPPORT_TEXTS.status(until)}</span>
              <span className="text-sm">{SUPPORT_TEXTS.statusThanks}</span>
            </p>
          )}

          {config.isPending ? (
            <div className="flex justify-center py-6 text-accent">
              <Spinner />
            </div>
          ) : config.isError ? (
            <ErrorState error={config.error} onRetry={() => void config.refetch()} />
          ) : links.length === 0 ? (
            <p className="rounded-2xl bg-surface p-4 text-center text-muted">{SUPPORT_TEXTS.noLinks}</p>
          ) : (
            <div className="flex flex-col gap-3">
              {links.map((l) =>
                l.kind === 'stripe' && auto ? (
                  <StripeButton key={`${l.kind}-${l.href}`} link={l} />
                ) : l.kind === 'twint' ? (
                  <TwintLink key={`${l.kind}-${l.href}`} link={l} />
                ) : (
                  <ExternalDonate key={`${l.kind}-${l.href}`} link={l} />
                ),
              )}
              <p className="text-center text-xs text-muted">{SUPPORT_TEXTS.external}</p>
              {manualKinds && user && (
                <p className="rounded-xl bg-surface2 p-3 text-sm" data-testid="support-mention">
                  {SUPPORT_TEXTS.mention(user.username)}
                </p>
              )}
            </div>
          )}

          <Link
            to="/profil/soutien"
            data-testid="support-mine-link"
            className="flex min-h-touch-lg items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-2 hover:bg-surface2 active:bg-surface2"
          >
            <IconHeart size={22} className="shrink-0 text-accent" />
            <span className="min-w-0 flex-1 font-medium">{MY_SUPPORT_TEXTS.link}</span>
            <IconChevronRight size={20} className="shrink-0 text-muted" />
          </Link>
        </div>

        <div className="flex flex-col gap-4">
          {overview.data && <CostsCard costs={overview.data.costs} />}
          <Card>
            <p className="text-sm text-muted" data-testid="support-thanks-note">
              {SUPPORT_TEXTS.thanks}
            </p>
            {overview.data && <p className="mt-2 text-sm text-muted">{MY_SUPPORT_TEXTS.duration(overview.data.supporter_months)}</p>}
            {manualKinds && <p className="mt-2 text-xs text-muted">{SUPPORT_TEXTS.manual}</p>}
            {auto && <p className="mt-2 text-xs text-muted">{SUPPORT_TEXTS.stripeAuto}</p>}
          </Card>
        </div>
      </div>
    </>
  );
}

function ExternalDonate({ link }: { link: DonationLink & { href: string } }) {
  return (
    <a href={link.href} target="_blank" rel="noopener noreferrer" data-testid={`support-donate-${link.kind}`} className={DONATE_CLASS}>
      {link.label || DONATION_KIND_LABELS[link.kind]}
      <IconExternal size={20} />
    </a>
  );
}

/** TWINT : bouton (téléphone) et QR code du lien (ordinateur, à scanner avec le téléphone). */
function TwintLink({ link }: { link: DonationLink & { href: string } }) {
  return (
    <div className="flex flex-col gap-3">
      <ExternalDonate link={link} />
      <div className="hidden items-center gap-4 rounded-2xl border border-divider bg-surface p-4 sm:flex">
        <QrCode value={link.href} label={SUPPORT_TEXTS.twintQr} size={144} testId="support-twint-qr" />
        <p className="text-sm text-muted">{SUPPORT_TEXTS.twintInstructions}</p>
      </div>
    </div>
  );
}

/** Stripe avec reconnaissance automatique : lien personnel (référence opaque, 24 h) puis page de paiement. */
function StripeButton({ link }: { link: DonationLink & { href: string } }) {
  const stripe = useStripeLink();
  const toast = useToast();
  return (
    <Button
      size="lg"
      block
      loading={stripe.isPending}
      data-testid="support-donate-stripe"
      onClick={() =>
        stripe.mutate(undefined, {
          // Navigation (pas une fenêtre surgissante, bloquée par Safari après un appel asynchrone).
          onSuccess: (r) => {
            // Défense en profondeur : jamais de navigation vers autre chose qu'une adresse https.
            const href = safeExternalUrl(r.url);
            if (href) window.location.assign(href);
            else toast.show(SUPPORT_TEXTS.stripeError, { variant: 'error' });
          },
          onError: () => toast.show(SUPPORT_TEXTS.stripeError, { variant: 'error' }),
        })
      }
    >
      {link.label || DONATION_KIND_LABELS.stripe}
      <IconExternal size={20} />
    </Button>
  );
}

function CostsCard({ costs }: { costs: SupportOverview['costs'] }) {
  const { t } = useTranslation('profile');
  const ratio = coverageRatio(costs);
  const pct = Math.round(ratio * 100);
  const pctText = new Intl.NumberFormat(getFormatLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(ratio);
  const rows: Array<{ key: string; label: string; value: number; strong?: boolean }> = [
    { key: 'ai', label: t('support.costs.ai'), value: costs.ai_chf },
    { key: 'hosting', label: t('support.costs.hosting'), value: costs.hosting_chf },
    { key: 'total', label: t('support.costs.total'), value: costs.total_chf, strong: true },
    { key: 'covered', label: t('support.costs.covered'), value: costs.covered_chf, strong: true },
  ];
  return (
    <Card title={t('support.costs.title')} data-testid="support-costs">
      <p className="text-sm text-muted">{t('support.costs.intro')}</p>
      <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-muted">{t('support.costs.month', { month: formatMonth(costs.month) })}</p>
      <dl className="mt-3 flex flex-col divide-y divide-divider">
        {rows.map((r) => (
          <div key={r.key} className="flex items-baseline justify-between gap-3 py-2">
            <dt className={cn(r.strong ? 'font-semibold' : 'text-muted')}>{r.label}</dt>
            <dd className={cn('tabular-nums', r.strong && 'text-lg font-bold')} data-testid={`support-costs-${r.key}`}>
              {formatChf(r.value)}
            </dd>
          </div>
        ))}
      </dl>
      <div
        className="mt-3 h-3 w-full overflow-hidden rounded-full bg-surface2"
        role="meter"
        aria-label={t('support.costs.meter')}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={pctText}
      >
        <div className="h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-sm text-muted">{t('support.costs.pct', { pct: pctText })}</p>
    </Card>
  );
}
