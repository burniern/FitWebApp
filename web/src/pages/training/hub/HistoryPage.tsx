import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CardioSession, WorkoutSummary } from '@shared/types';
import { useCardioList } from '../../../api/cardio';
import { useWorkoutHistory } from '../../../api/training';
import { useCardioStore } from '../../../lib/cardio';
import { CardioSessionRow } from '../cardio/CardioWidgets';
import { Button, EmptyState, ErrorState, PageHeader, useWideLayout } from '../../../components';
import { IconChevronRight, IconTraining } from '../../../components/icons';
import { cn } from '../../../lib/cn';
import { formatDateWithYear, formatDuration, formatTime } from '../../../lib/format';
import { useBreakpoint } from '../../../lib/useBreakpoint';
import { formatVolume } from './labels';
import { Badge, LoadingBlock } from './ui';

export function WorkoutStats({ w }: { w: Pick<WorkoutSummary, 'duration_s' | 'volume_kg' | 'set_count' | 'exercise_count'> }) {
  const { t } = useTranslation(['training', 'common']);
  const parts = [
    w.duration_s !== null ? formatDuration(w.duration_s) : null,
    formatVolume(w.volume_kg),
    t('history.setCount', { count: w.set_count }),
    t('hub.exerciseCount', { count: w.exercise_count }),
  ].filter(Boolean);
  return <span className="block text-sm tabular-nums text-muted">{parts.join(' · ')}</span>;
}

function WorkoutRow({ w, selectedId }: { w: WorkoutSummary; selectedId?: string }) {
  const { t } = useTranslation(['training', 'common']);
  return (
    <li key={w.id}>
      <Link
        to={`/entrainement/historique/${w.id}`}
        data-testid="history-item"
        aria-current={w.id === selectedId ? 'page' : undefined}
        className={cn('flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2', w.id === selectedId && 'bg-accent/10')}
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{w.name}</span>
            {w.new_records > 0 && <Badge tone="accent">{t('history.records', { count: w.new_records })}</Badge>}
          </span>
          <span className="block text-sm text-muted">
            {formatDateWithYear(w.started_at)} · {formatTime(w.started_at)}
          </span>
          <WorkoutStats w={w} />
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/** Liste des séances terminées (pagination « Charger plus ») ; `selectedId` : séance affichée à côté (PC). */
export function HistoryList({ selectedId }: { selectedId?: string }) {
  const { t } = useTranslation(['training', 'common']);
  const history = useWorkoutHistory();
  const cardio = useCardioList();
  const local = useCardioStore();
  const items = useMemo(() => history.data?.pages.flat() ?? [], [history.data]);
  // Phase 18 : le cardio s'intercale dans l'historique (jusqu'à la plus ancienne séance chargée tant qu'il en reste).
  const merged = useMemo(() => {
    const deleted = new Set(local.deleted);
    const pendingIds = new Set(local.pending.map((p) => p.id));
    const oldest = history.hasNextPage ? items[items.length - 1]?.started_at : undefined;
    const sessions = [...local.pending, ...(cardio.data ?? []).filter((s) => !deleted.has(s.id) && !pendingIds.has(s.id))].filter(
      (s) => !oldest || s.started_at >= oldest,
    );
    const rows: Array<{ kind: 'workout'; w: WorkoutSummary } | { kind: 'cardio'; s: CardioSession; pending: boolean }> = [
      ...items.map((w) => ({ kind: 'workout' as const, w })),
      ...sessions.map((s) => ({ kind: 'cardio' as const, s, pending: pendingIds.has(s.id) })),
    ];
    return rows.sort((a, b) => (b.kind === 'workout' ? b.w.started_at : b.s.started_at).localeCompare(a.kind === 'workout' ? a.w.started_at : a.s.started_at));
  }, [items, cardio.data, local.pending, local.deleted, history.hasNextPage]);

  if (history.isPending) return <LoadingBlock />;
  if (history.isError && items.length === 0) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  if (merged.length === 0) return <EmptyState icon={<IconTraining />} title={t('history.emptyTitle')} description={t('history.emptyText')} />;
  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
        {merged.map((row) =>
          row.kind === 'cardio' ? <CardioSessionRow key={row.s.id} s={row.s} pending={row.pending} /> : <WorkoutRow key={row.w.id} w={row.w} selectedId={selectedId} />,
        )}
      </ul>
      {history.hasNextPage && (
        <Button
          variant="secondary"
          block
          loading={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
          data-testid="history-load-more"
        >
          {t('loadMore')}
        </Button>
      )}
    </div>
  );
}

/** `/entrainement/historique` : séances terminées ; PC : liste + zone de détail. */
export function HistoryPage() {
  const { t } = useTranslation(['training', 'common']);
  const desktop = useBreakpoint() === 'desktop';
  useWideLayout();

  return (
    <>
      <PageHeader title={t('history.title')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <HistoryList />
        {desktop && (
          <div className="sticky top-4 hidden rounded-2xl border border-dashed border-divider p-8 text-center text-muted lg:block" data-testid="history-detail-placeholder">
            {t('history.choose')}
          </div>
        )}
      </div>
    </>
  );
}
