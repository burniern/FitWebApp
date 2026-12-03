import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Measurement } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useDeleteMeasurement, useMeasurements } from '../../api/hooks';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Spinner, useToast } from '../../components';
import { MeasurementSheet } from '../../components/body/MeasurementSheet';
import { TimeChart } from '../../components/body/TimeChart';
import { MoreOptions } from '../../components/food';
import { IconPlus, IconProgress, IconTrash } from '../../components/icons';
import {
  formatDelta,
  MEASUREMENT_FIELDS,
  measurementDisplay,
  measurementLabel,
  measurementSeries,
  type MeasurementKey,
} from '../../lib/body';
import { cn } from '../../lib/cn';
import { formatDate, formatNumber, formatRelativeDay, formatShortDate } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';
import { displayUnit, toDisplay } from '../../lib/units';

export function MeasurementsTab() {
  const { t } = useTranslation('progress');
  const measurements = useMeasurements();
  const [adding, setAdding] = useState(false);

  return (
    <div className="flex flex-col gap-4">
      {measurements.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : measurements.isError ? (
        <ErrorState error={measurements.error} onRetry={() => void measurements.refetch()} />
      ) : measurements.data.length === 0 ? (
        <EmptyState icon={<IconProgress />} title={t('measures.emptyTitle')} description={t('measures.emptyText')} />
      ) : (
        <MeasurementsContent items={measurements.data} />
      )}
      <Button
        size="lg"
        block
        icon={<IconPlus size={22} />}
        onClick={() => setAdding(true)}
        data-testid="measure-add"
        className="sticky z-10 lg:mx-auto lg:max-w-md"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
      >
        {t('measures.add')}
      </Button>
      <MeasurementSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function MeasurementsContent({ items }: { items: Measurement[] }) {
  const { t } = useTranslation('progress');
  usePreferences(); // unités à jour
  const available = MEASUREMENT_FIELDS.filter((f) => items.some((m) => m[f.key] !== null));
  const [selected, setSelected] = useState<MeasurementKey>(available[0]?.key ?? 'waist_cm');
  const field = MEASUREMENT_FIELDS.find((f) => f.key === selected)!;
  const label = measurementLabel(field.key);
  const raw = useMemo(() => measurementSeries(items, selected), [items, selected]);
  const isLength = field.unit === 'cm';
  const unit = isLength ? displayUnit('length') : '%';
  const data = isLength ? raw.map((p) => ({ ...p, value: toDisplay('length', p.value) })) : raw;
  const last = raw[raw.length - 1];
  const first = raw[0];
  const diff = last && first && first !== last ? last.value - first.value : null;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
      <Card title={t('measures.chartTitle')}>
        <div className="mb-3 flex flex-wrap gap-2" role="radiogroup" aria-label={t('measures.choose')}>
          {MEASUREMENT_FIELDS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="radio"
              aria-checked={f.key === selected}
              onClick={() => setSelected(f.key)}
              data-testid={`measure-chip-${f.key}`}
              className={cn(
                'min-h-touch rounded-full border px-4 text-sm font-medium',
                f.key === selected ? 'border-accent bg-accent/15 text-accent' : 'border-border text-muted hover:text-text',
              )}
            >
              {measurementLabel(f.key)}
            </button>
          ))}
        </div>
        {last && (
          <p className="mb-2 flex flex-wrap items-baseline gap-x-2">
            <span className="text-4xl font-bold tabular-nums" data-testid="measure-latest">
              {measurementDisplay(field.unit, last.value).value}
            </span>
            <span className="text-muted">{unit}</span>
            {diff !== null && first && (
              <span className="ms-auto text-sm tabular-nums text-muted">
                {t('measures.since', {
                  delta: isLength ? formatDelta(diff, 'length') : `${diff >= 0 ? '+' : '−'}${formatNumber(Math.abs(diff), 1)} %`,
                  date: formatShortDate(first.date),
                })}
              </span>
            )}
          </p>
        )}
        {data.length >= 2 ? (
          <TimeChart
            data={data}
            unit={unit}
            ariaLabel={t('measures.chartAria', { name: label, count: data.length })}
            series={[{ key: 'value', name: label, dots: true }]}
          />
        ) : (
          <p className="py-8 text-center text-sm text-muted">
            {data.length === 0 ? t('measures.noValue', { name: label }) : t('measures.oneValue')}
          </p>
        )}
      </Card>
      <MoreOptions testId="measure-history-more">
        <MeasurementHistory items={items} />
      </MoreOptions>
    </div>
  );
}

function MeasurementHistory({ items }: { items: Measurement[] }) {
  const { t } = useTranslation('progress');
  const toast = useToast();
  const del = useDeleteMeasurement();
  const [toDelete, setToDelete] = useState<Measurement | null>(null);

  return (
    <Card title={t('measures.history')} padded={false} className="pt-4">
      <ul className="divide-y divide-divider" data-testid="measure-list">
        {items.map((m) => (
          <li key={m.id} className="flex items-start gap-3 py-2 ps-4 pe-1">
            <div className="min-w-0 flex-1 py-1">
              <p className="font-medium first-letter:uppercase">{formatRelativeDay(m.date)}</p>
              <p className="text-sm tabular-nums text-muted">
                {MEASUREMENT_FIELDS.filter((f) => m[f.key] !== null)
                  .map((f) => {
                    const d = measurementDisplay(f.unit, m[f.key] as number);
                    return `${measurementLabel(f.key)} ${d.value} ${d.unit}`;
                  })
                  .join(' · ')}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('measures.deleteAria', { date: formatDate(m.date) })}
              onClick={() => setToDelete(m)}
              className="text-muted"
            >
              <IconTrash size={20} />
            </Button>
          </li>
        ))}
      </ul>
      <ConfirmSheet
        open={toDelete !== null}
        title={t('measures.confirmTitle')}
        message={toDelete ? t('measures.confirmText', { date: formatDate(toDelete.date) }) : undefined}
        loading={del.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          del.mutate(toDelete.id, {
            onSuccess: () => {
              toast.show(t('measures.deleted'));
              setToDelete(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}
