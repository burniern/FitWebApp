import { useTranslation } from 'react-i18next';
import { useMe } from '../api/hooks';
import { usePublicConfig } from '../api/public';
import { Card, ErrorState, PageHeader, Spinner } from '../components';
import { IconExternal, IconHeart } from '../components/icons';
import { DONATION_KIND_LABELS, isSupporter, safeDonationLinks, SUPPORT_TEXTS } from '../lib/support';

/** `/soutenir` : dons (TWINT, PayPal, Stripe) ouverts sur le site du prestataire. */
export function SupportPage() {
  useTranslation('profile');
  const config = usePublicConfig();
  const me = useMe();
  const user = me.data?.user;
  const supporter = isSupporter(user);
  const links = safeDonationLinks(config.data?.donation_links);

  return (
    <>
      <PageHeader title={SUPPORT_TEXTS.title} back />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 pb-4" data-testid="support-page">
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

        {supporter && user?.supporter_until && (
          <p className="rounded-2xl border border-accent/40 bg-accent/10 p-4" data-testid="support-status">
            <span className="block font-semibold text-accent">{SUPPORT_TEXTS.status(user.supporter_until)}</span>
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
            {links.map((l) => (
              <a
                key={`${l.kind}-${l.href}`}
                href={l.href}
                target="_blank"
                rel="noopener noreferrer"
                data-testid={`support-donate-${l.kind}`}
                className="inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent active:bg-accent-fill/80"
              >
                {l.label || DONATION_KIND_LABELS[l.kind]}
                <IconExternal size={20} />
              </a>
            ))}
            <p className="text-center text-xs text-muted">{SUPPORT_TEXTS.external}</p>
          </div>
        )}

        <p className="px-1 text-sm text-muted" data-testid="support-thanks-note">
          {SUPPORT_TEXTS.thanks}
        </p>
        <p className="px-1 text-xs text-muted">{SUPPORT_TEXTS.manual}</p>
      </div>
    </>
  );
}
