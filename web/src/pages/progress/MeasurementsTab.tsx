import { useMemo, useState } from 'react';
import type { Measurement } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useDeleteMeasurement, useMeasurements } from '../../api/hooks';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Spinner, useToast } from '../../components';
import { MeasurementSheet } from '../../components/body/MeasurementSheet';
import { TimeChart } from '../../components/body/TimeChart';
import { IconPlus, IconProgress, IconTrash } from '../../components/icons';
import { MEASUREMENT_FIELDS, measurementSeries, type MeasurementKey } from '../../lib/body';
import { cn } from '../../lib/cn';
import { formatDate, formatNumber, formatRelativeDay, formatShortDate } from '../../lib/format';

export function MeasurementsTab() {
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
        <EmptyState
          icon={<IconProgress />}
          title="Aucune mensuration"
          description="Tour de taille, hanches, bras… pour voir les progrès que la balance ne montre pas."
        />
      ) : (
        <MeasurementsContent items={measurements.data} />
      )}
      <Button
        size="lg"
        block
        icon={<IconPlus size={22} />}
        onClick={() => setAdding(true)}
        data-testid="measure-add"
        className="sticky z-10"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
      >
        Ajouter des mensurations
      </Button>
      <MeasurementSheet open={adding} onClose={() => setAdding(false)} />
    </div>
  );
}

function MeasurementsContent({ items }: { items: Measurement[] }) {
  const available = MEASUREMENT_FIELDS.filter((f) => items.some((m) => m[f.key] !== null));
  const [selected, setSelected] = useState<MeasurementKey>(available[0]?.key ?? 'waist_cm');
  const field = MEASUREMENT_FIELDS.find((f) => f.key === selected)!;
  const data = useMemo(() => measurementSeries(items, selected), [items, selected]);
  const last = data[data.length - 1];
  const first = data[0];

  return (
    <>
      <Card title="Évolution">
        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1" role="radiogroup" aria-label="Mesure affichée">
          {MEASUREMENT_FIELDS.map((f) => (
            <button
              key={f.key}
              type="button"
              role="radio"
              aria-checked={f.key === selected}
              onClick={() => setSelected(f.key)}
              data-testid={`measure-chip-${f.key}`}
              className={cn(
                'min-h-[48px] shrink-0 rounded-full border px-4 text-sm font-medium',
                f.key === selected ? 'border-accent bg-accent/15 text-accent' : 'border-border text-muted',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        {last && (
          <p className="mb-2 flex flex-wrap items-baseline gap-x-2">
            <span className="text-4xl font-bold tabular-nums" data-testid="measure-latest">
              {formatNumber(last.value, 1)}
            </span>
            <span className="text-muted">{field.unit}</span>
            {first && first !== last && (
              <span className="ml-auto whitespace-nowrap text-sm tabular-nums text-muted">
                {last.value - first.value >= 0 ? '+' : '−'}
                {formatNumber(Math.abs(last.value - first.value), 1)}&nbsp;{field.unit} depuis le{' '}
                {formatShortDate(first.date)}
              </span>
            )}
          </p>
        )}
        {data.length >= 2 ? (
          <TimeChart
            data={data}
            unit={field.unit}
            ariaLabel={`Graphique : ${field.label}`}
            series={[{ key: 'value', name: field.label, dots: true }]}
          />
        ) : (
          <p className="py-8 text-center text-sm text-muted">
            {data.length === 0
              ? `Aucune valeur « ${field.label} » enregistrée.`
              : 'Ajoutez une deuxième mesure pour voir la courbe.'}
          </p>
        )}
      </Card>
      <MeasurementHistory items={items} />
    </>
  );
}

function MeasurementHistory({ items }: { items: Measurement[] }) {
  const toast = useToast();
  const del = useDeleteMeasurement();
  const [toDelete, setToDelete] = useState<Measurement | null>(null);

  return (
    <Card title="Historique" padded={false} className="pt-4">
      <ul className="divide-y divide-border/60" data-testid="measure-list">
        {items.map((m) => (
          <li key={m.id} className="flex items-start gap-3 py-2 pl-4 pr-1">
            <div className="min-w-0 flex-1 py-1">
              <p className="font-medium">{formatRelativeDay(m.date)}</p>
              <p className="text-sm tabular-nums text-muted">
                {MEASUREMENT_FIELDS.filter((f) => m[f.key] !== null)
                  .map((f) => `${f.label} ${formatNumber(m[f.key] as number, 1)} ${f.unit}`)
                  .join(' · ')}
              </p>
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Supprimer les mensurations du ${formatDate(m.date)}`}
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
        title="Supprimer ces mensurations ?"
        message={toDelete ? `Mesures du ${formatDate(toDelete.date)}.` : undefined}
        loading={del.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          del.mutate(toDelete.id, {
            onSuccess: () => {
              toast.show('Mensurations supprimées.');
              setToDelete(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}
