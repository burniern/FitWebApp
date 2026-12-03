import { useMemo, useState } from 'react';
import type { WeightEntry } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useDeleteWeight, useWeights } from '../../api/hooks';
import {
  Button,
  Card,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  SegmentedControl,
  Spinner,
  useToast,
} from '../../components';
import { TimeChart } from '../../components/body/TimeChart';
import { WeightSheet } from '../../components/body/WeightSheet';
import { IconPlus, IconProgress, IconTrash } from '../../components/icons';
import { formatDelta, PERIODS, weightChange, weightChartData, type Period } from '../../lib/body';
import { cn } from '../../lib/cn';
import { formatDate, formatKg, formatNumber, formatRelativeDay } from '../../lib/format';

export function WeightTab() {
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
        <EmptyState
          icon={<IconProgress />}
          title="Aucune pesée"
          description="Pesez-vous le matin, à jeun, pour suivre votre tendance."
        />
      ) : (
        <WeightContent weights={weights.data} />
      )}
      <Button
        size="lg"
        block
        icon={<IconPlus size={22} />}
        onClick={() => setAdding(true)}
        data-testid="weight-add"
        className="sticky z-10"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
      >
        Ajouter une pesée
      </Button>
      <WeightSheet open={adding} onClose={() => setAdding(false)} weights={weights.data} />
    </div>
  );
}

function WeightContent({ weights }: { weights: WeightEntry[] }) {
  const [period, setPeriod] = useState<Period>('3m');
  const latest = weights[0]!;
  const d7 = weightChange(weights, 7);
  const d30 = weightChange(weights, 30);
  const data = useMemo(() => weightChartData(weights, period), [weights, period]);

  return (
    <>
      <Card>
        <p className="text-sm text-muted">Dernière pesée · {formatRelativeDay(latest.date)}</p>
        <p className="mt-1 flex items-baseline gap-2">
          <span className="text-6xl font-bold leading-none tabular-nums" data-testid="weight-latest">
            {formatNumber(latest.weight_kg, 1)}
          </span>
          <span className="text-xl text-muted">kg</span>
        </p>
        <dl className="mt-4 grid grid-cols-2 gap-2">
          <Delta label="Sur 7 jours" value={d7} testId="weight-delta-7" />
          <Delta label="Sur 30 jours" value={d30} testId="weight-delta-30" />
        </dl>
      </Card>

      <Card title="Évolution">
        <SegmentedControl
          ariaLabel="Période du graphique"
          options={PERIODS}
          value={period}
          onChange={setPeriod}
          size="sm"
          testIdPrefix="weight-period"
          className="mb-3"
        />
        {data.length >= 2 ? (
          <>
            <TimeChart
              data={data}
              unit="kg"
              ariaLabel="Graphique de l’évolution du poids"
              series={[
                { key: 'weight', name: 'Poids', dots: true },
                { key: 'trend', name: 'Tendance (7 j)', color: '#F3F5F7', dashed: true },
              ]}
            />
            <p className="mt-2 flex items-center gap-4 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <span className="h-0.5 w-4 rounded bg-accent-fill" aria-hidden="true" /> Poids
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-0 w-4 border-t-2 border-dashed border-text" aria-hidden="true" /> Tendance (moyenne 7 jours)
              </span>
            </p>
          </>
        ) : (
          <p className="py-8 text-center text-sm text-muted">
            Pas assez de pesées sur cette période pour tracer une courbe.
          </p>
        )}
      </Card>

      <WeightHistory weights={weights} />
    </>
  );
}

function Delta({ label, value, testId }: { label: string; value: number | null; testId: string }) {
  return (
    <div className="rounded-xl bg-surface2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={cn('text-lg font-semibold tabular-nums', value === null ? 'text-muted' : 'text-text')}
        data-testid={testId}
      >
        {formatDelta(value)}
      </dd>
    </div>
  );
}

const PAGE = 15;

function WeightHistory({ weights }: { weights: WeightEntry[] }) {
  const toast = useToast();
  const del = useDeleteWeight();
  const [toDelete, setToDelete] = useState<WeightEntry | null>(null);
  const [limit, setLimit] = useState(PAGE);

  return (
    <Card title="Pesées récentes" padded={false} className="pt-4">
      <ul className="divide-y divide-divider" data-testid="weight-list">
        {weights.slice(0, limit).map((w) => (
          <li key={w.id} className="flex min-h-touch-lg items-center gap-3 ps-4 pe-1">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{formatRelativeDay(w.date)}</p>
              {w.note && <p className="truncate text-sm text-muted">{w.note}</p>}
            </div>
            <span className="font-semibold tabular-nums">{formatKg(w.weight_kg)}</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Supprimer la pesée du ${formatDate(w.date)}`}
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
            Afficher plus
          </Button>
        </div>
      )}
      <ConfirmSheet
        open={toDelete !== null}
        title="Supprimer cette pesée ?"
        message={toDelete ? `${formatKg(toDelete.weight_kg)} le ${formatDate(toDelete.date)}.` : undefined}
        loading={del.isPending}
        onClose={() => setToDelete(null)}
        onConfirm={() => {
          if (!toDelete) return;
          del.mutate(toDelete.id, {
            onSuccess: () => {
              toast.show('Pesée supprimée.');
              setToDelete(null);
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          });
        }}
      />
    </Card>
  );
}
