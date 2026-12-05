import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { UserDonation } from '@shared/types';
import { useSupportOverview } from '../../api/support';
import { Card, ErrorState, PageHeader, Spinner, useWideLayout } from '../../components';
import { IconHeart } from '../../components/icons';
import { cn } from '../../lib/cn';
import { formatDay } from '../../lib/datetime';
import {
  DONATION_SOURCE_LABELS,
  DONATION_STATUS_LABELS,
  formatMoney,
  MY_SUPPORT_TEXTS,
  supporterState,
} from '../../lib/support';

/**
 * `/profil/soutien` : « Mon soutien » — statut, date d'expiration et historique de SES dons (filtré par le serveur
 * sur la session). Aucun montant d'autrui.
 */
export function MySupportPage() {
  useTranslation('profile');
  const overview = useSupportOverview();
  useWideLayout();
  return (
    <>
      <PageHeader title={MY_SUPPORT_TEXTS.title} back />
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 gap-4 pb-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start" data-testid="my-support-page">
        {overview.isPending ? (
          <div className="flex justify-center py-10 text-accent lg:col-span-2">
            <Spinner />
          </div>
        ) : overview.isError ? (
          <div className="lg:col-span-2">
            <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
          </div>
        ) : (
          <>
            <StatusCard until={overview.data.supporter_until} months={overview.data.supporter_months} />
            <Card title={MY_SUPPORT_TEXTS.history}>
              {overview.data.donations.length === 0 ? (
                <p className="text-muted">{MY_SUPPORT_TEXTS.empty}</p>
              ) : (
                <ul className="flex flex-col divide-y divide-divider">
                  {overview.data.donations.map((d) => (
                    <DonationRow key={d.id} d={d} />
                  ))}
                </ul>
              )}
            </Card>
          </>
        )}
      </div>
    </>
  );
}

function StatusCard({ until, months }: { until: string | null; months: number }) {
  const state = supporterState(until);
  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn('flex items-start gap-3 rounded-2xl border p-4', state === 'active' ? 'border-accent/40 bg-accent/10' : 'border-divider bg-surface')}
        data-testid="my-support-status"
        data-state={state}
      >
        <IconHeart className={cn('mt-0.5 shrink-0', state === 'active' ? 'text-accent' : 'text-muted')} />
        <div className="min-w-0">
          <p className="text-lg font-semibold" data-testid="my-support-until">
            {state === 'active' && until ? MY_SUPPORT_TEXTS.active(until) : state === 'expired' && until ? MY_SUPPORT_TEXTS.expired(until) : MY_SUPPORT_TEXTS.none}
          </p>
          <p className="mt-1 text-sm text-muted">{MY_SUPPORT_TEXTS.duration(months)}</p>
        </div>
      </div>
      <Link
        to="/soutenir"
        data-testid="my-support-donate"
        className="inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent active:bg-accent-fill/80"
      >
        {MY_SUPPORT_TEXTS.donate}
      </Link>
    </div>
  );
}

function DonationRow({ d }: { d: UserDonation }) {
  const amount = formatMoney(d.amount_cents, d.currency);
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-3" data-testid="my-support-donation" data-status={d.status}>
      <div className="min-w-0">
        <p className="font-semibold tabular-nums">{amount ?? MY_SUPPORT_TEXTS.legacy}</p>
        <p className="text-sm text-muted">
          {DONATION_SOURCE_LABELS[d.source]} · {formatDay(d.donated_at)}
        </p>
        {d.supporter_until && <p className="text-sm text-muted">{MY_SUPPORT_TEXTS.until(d.supporter_until)}</p>}
      </div>
      <span
        className={cn(
          'shrink-0 rounded-full px-3 py-1 text-sm font-medium',
          d.status === 'completed' ? 'bg-accent/15 text-accent' : 'bg-surface2 text-muted',
        )}
      >
        {DONATION_STATUS_LABELS[d.status]}
      </span>
    </li>
  );
}
