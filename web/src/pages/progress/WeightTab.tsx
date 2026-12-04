import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WeightEntry } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useDeleteWeight, useWeights } from '../../api/hooks';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, SegmentedControl, Spinner, useToast } from '../../components';
import { TimeChart } from '../../components/body/TimeChart';
import { WeightSheet } from '../../components/body/WeightSheet';
import { MoreOptions } from '../../components/food';
import { IconPlus, IconProgress, IconTrash } from '../../components/icons';
import { formatDelta, periodOptions, weightChange, weightChartData, type Period } from '../../lib/body';
import { cn } from '../../lib/cn';
import { formatDate, formatKg, formatQuantityValue, formatRelativeDay } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';
import { displayUnit, toDisplay } from '../../lib/units';

export function WeightTab() {
  const { t } = useTranslation('progress');
  const weights = useWeights();
  const [adding, setAdding] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {weights.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : weights.isError ? (
        <ErrorState error={weights.error} onRetry={() => void weights.refetch()} />
      ) : weights.data.length === 0 ? (
        <EmptyState icon={<IconProgress />} title={t('weight.emptyTitle')} description={t('weight.emptyText')} />
      ) : (
        <WeightContent weights={weights.data} />
      )}
      <Button
        size="lg"
        block
        icon={<IconPlus size={22} />}
        onClick={() => setAdding(true)}
        data-testid="weight-add"
        className="sticky z-10 lg:mx-auto lg:max-w-md"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
      >
        {t('weight.add')}
      </Button>
      <WeightSheet open={adding} onClose={() => setAdding(false)} weights={weights.data} />
    </div>
  );
}

function WeightContent({ weights }: { weights: WeightEntry[] }) {
  const { t } = useTranslation('progress');
  usePreferences(); // unités à jour
  const [period, setPeriod] = useState<Period>('3m');
  const latest = weights[0]!;
  const d7 = weightChange(weights, 7);
  const d30 = weightChange(weights, 30);
  const raw = useMemo(() => weightChartData(weights, period), [weights, period]);
  const data = raw.map((p) => ({ ...p, weight: toDisplay('weight', p.weight), trend: toDisplay('weight', p.trend) }));
  const unit = displayUnit('weight');

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
      <div className="flex flex-col gap-4">
        <Card>
          <p className="text-sm text-muted">{t('weight.latest', { day: formatRelativeDay(latest.date) })}</p>
          <p className="mt-1 flex items-baseline gap-2">
            <span className="text-6xl font-bold leading-none tabular-nums" data-testid="weight-latest">
              {formatQuantityValue('weight', latest.weight_kg, 1)}
            </span>
            <span className="text-xl text-muted">{unit}</span>
          </p>
          <dl className="mt-4 grid grid-cols-2 gap-2">
            <Delta label={t('weight.over7')} value={d7} testId="weight-delta-7" />
            <Delta label={t('weight.over30')} value={d30} testId="weight-delta-30" />
          </dl>
        </Card>

        <Card title={t('weight.chartTitle')}>
          <MoreOptions testId="weight-period-more" className="mb-3">
            <SegmentedControl
              ariaLabel={t('weight.periodLabel')}
              options={periodOptions()}
              value={period}
              onChange={setPeriod}
              size="sm"
              testIdPrefix="weight-period"
              className="mb-3"
            />
          </MoreOptions>
          {data.length >= 2 ? (
            <>
              <TimeChart
                data={data}
                unit={unit}
                ariaLabel={t('weight.chartAria', {
                  from: formatDate(data[0]!.date),
                  to: formatDate(data[data.length - 1]!.date),
                  first: formatKg(raw[0]!.weight),
                  last: formatKg(raw[raw.length - 1]!.weight),
                })}
                series={[
                  { key: 'weight', name: t('weight.series'), dots: true },
                  { key: 'trend', name: t('weight.trend'), color: 'text', dashed: true },
                ]}
              />
              <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                <span className="flex items-center gap-1.5">
                  <span className="h-0.5 w-4 rounded bg-accent" aria-hidden="true" /> {t('weight.series')}
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-0 w-4 border-t-2 border-dashed border-text" aria-hidden="true" /> {t('weight.trendLegend')}
                </span>
              </p>
            </>
          ) : (
            <p className="py-8 text-center text-sm text-muted">{t('weight.notEnough')}</p>
          )}
        </Card>
      </div>

      <MoreOptions testId="weight-history-more">
        <WeightHistory weights={weights} />
      </MoreOptions>
    </div>
  );
}

function Delta({ label, value, testId }: { label: string; value: number | null; testId: string }) {
  return (
    <div className="rounded-xl bg-surface2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className={cn('text-lg font-semibold tabular-nums', value === null ? 'text-muted' : 'text-text')} data-testid={testId}>
        {formatDelta(value)}
      </dd>
    </div>
  );
}

const PAGE = 15;

function WeightHistory({ weights }: { weights: WeightEntry[] }) {
  const { t } = useTranslation(['progress', 'common']);
  const toast = useToast();
  const del = useDeleteWeight();
  const [toDelete, setToDelete] = useState<WeightEntry | null>(null);
  const [limit, setLimit] = useState(PAGE);

  return (
    <Card title={t('weight.history')} padded={false} className="pt-4">
      <ul className="divide-y divide-divider" data-testid="weight-list">
        {weights.slice(0, limit).map((w) => (
          <li key={w.id} className="flex min-h-touch-lg items-center gap-3 ps-4 pe-1">
            <div className="min-w-0 flex-1">
              <p className="font-medium first-letter:uppercase">{formatRelativeDay(w.date)}</p>
              {w.note && <p className="break-words text-sm text-muted">{w.note}</p>}
            </div>
            <span className="font-semibold tabular-nums">{formatKg(w.weight_kg)}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('weight.deleteAria', { date: formatDate(w.date) })}
              onClick={() => setToDelete(w)}
              className="text-muted"
            >
              <IconTrash size={20} />
            </Button>
          </li>
        ))}
      </ul>
      {weights.length > limit && (
        <div className="p-3">
          <Button variant="ghost" block onClick={() => setLimit((l) => l + PAGE)}>
            {t('weight.showMore')}
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={toDelete !== null}
        title={t('weight.confirmTitle')}
        message={toDelete ? t('weight.confirmText', { weight: formatKg(toDelete.weight_kg), date: formatDate(toDelete.date) }) : undefined}
        loading={del.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          del.mutate(toDelete.id, {
            onSuccess: () => {
              toast.show(t('weight.deleted'));
              setToDelete(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}
