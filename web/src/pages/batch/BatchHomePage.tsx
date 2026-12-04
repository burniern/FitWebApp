import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { BatchPlanSummary } from '@shared/types';
import { useBatchPlans } from '../../api/batch';
import { EmptyState, ErrorState, PageHeader, PageSpinner, useWideLayout } from '../../components';
import { IconChevronRight, IconJournal, IconPlus, IconPot } from '../../components/icons';
import { cn } from '../../lib/cn';
import { formatPeriod, mealLabelOf, PLAN_STATUS_LABELS, SITES_LIST_TEXT } from '../../lib/batch';
import { formatNumber } from '../../lib/format';

/** `/nutrition/batch` : historique des plans, nouveau plan, bibliothèque. Sur PC : actions à gauche, plans à droite. */
export function BatchHomePage() {
  const { t } = useTranslation('batch');
  const plans = useBatchPlans();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('home.title')} subtitle={t('home.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-4">
          <Link
            to="/nutrition/batch/bibliotheque"
            data-testid="batch-library-link"
            className="flex min-h-touch-lg items-center gap-3 rounded-2xl border border-divider bg-surface px-4 hover:bg-surface2 active:bg-surface2"
          >
            <IconJournal className="text-accent" />
            <span className="flex-1 font-semibold">{t('home.library')}</span>
            <IconChevronRight className="text-muted" />
          </Link>
          <Link
            to="/nutrition/batch/bibliotheque"
            data-testid="batch-import-cta"
            className="flex flex-col gap-1 rounded-2xl border border-accent/40 bg-accent/10 p-4 hover:bg-accent/20 active:bg-accent/20"
          >
            <span className="flex items-center gap-2 font-semibold">
              <IconPlus size={20} className="text-accent" />
              {t('home.importCta')}
            </span>
            <span className="text-sm text-muted">{t('home.importText', { sites: SITES_LIST_TEXT })}</span>
          </Link>
        </div>

        <div className="flex flex-col gap-4">
          {plans.isPending ? (
            <PageSpinner />
          ) : plans.isError ? (
            <ErrorState error={plans.error} onRetry={() => void plans.refetch()} />
          ) : plans.data.length === 0 ? (
            <EmptyState icon={<IconPot />} title={t('home.empty')} description={t('home.emptyText')} />
          ) : (
            <section aria-labelledby="plans-title">
              <h2 id="plans-title" className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
                {t('home.plans')}
              </h2>
              <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
                {plans.data.map((p) => (
                  <PlanRow key={p.id} plan={p} />
                ))}
              </ul>
            </section>
          )}

          <Link
            to="/nutrition/batch/nouveau"
            data-testid="batch-new"
            className="sticky z-10 inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent shadow-lg shadow-black/40 hover:bg-accent-fill/90 active:bg-accent-fill/80 lg:static lg:mx-auto lg:max-w-md lg:shadow-none"
            style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
          >
            <IconPlus size={22} />
            {t('home.new')}
          </Link>
        </div>
      </div>
    </>
  );
}

function PlanRow({ plan: p }: { plan: BatchPlanSummary }) {
  const { t } = useTranslation('batch');
  const tone = p.status === 'done' ? 'text-accent' : p.status === 'failed' ? 'text-danger' : 'text-carbs';
  return (
    <li>
      <Link
        to={`/nutrition/batch/${p.id}`}
        data-testid="batch-plan-row"
        className="flex min-h-[72px] items-center gap-3 px-4 py-3 hover:bg-surface2 active:bg-surface2"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2">
            <span className="font-semibold first-letter:uppercase">{formatPeriod(p.request.start_date, p.request.days)}</span>
            <span className={cn('text-xs font-semibold', tone)}>
              {PLAN_STATUS_LABELS[p.status]}
              {p.status !== 'done' && p.status !== 'failed' ? ` · ${formatNumber(p.progress, 0)} %` : ''}
            </span>
          </span>
          <span className="block text-sm text-muted">
            {p.request.meals.map(mealLabelOf).join(', ')} · {t('home.days', { count: p.request.days })}
          </span>
          {p.recipe_titles.length > 0 && <span className="mt-0.5 block break-words text-sm">{p.recipe_titles.join(' · ')}</span>}
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}
