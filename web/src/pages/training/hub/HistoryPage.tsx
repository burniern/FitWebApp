import { Link } from 'react-router-dom';
import type { WorkoutSummary } from '@shared/types';
import { useWorkoutHistory } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader } from '../../../components';
import { IconChevronRight, IconTraining } from '../../../components/icons';
import { formatDateWithYear, formatDuration, formatTime } from '../../../lib/format';
import { formatVolume } from './labels';
import { Badge, LoadingBlock } from './ui';

export function WorkoutStats({ w }: { w: Pick<WorkoutSummary, 'duration_s' | 'volume_kg' | 'set_count' | 'exercise_count'> }) {
  return (
    <span className="block text-sm tabular-nums text-muted">
      {w.duration_s !== null ? `${formatDuration(w.duration_s)} · ` : ''}
      {formatVolume(w.volume_kg)} · {w.set_count} série{w.set_count > 1 ? 's' : ''} · {w.exercise_count} exercice
      {w.exercise_count > 1 ? 's' : ''}
    </span>
  );
}

/** `/entrainement/historique` : séances terminées, pagination « Charger plus ». */
export function HistoryPage() {
  const history = useWorkoutHistory();
  const items = history.data?.pages.flat() ?? [];

  return (
    <>
      <PageHeader title="Historique" back />
      <div className="flex flex-col gap-3 pb-4">
        {history.isPending ? (
          <LoadingBlock />
        ) : history.isError && items.length === 0 ? (
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={<IconTraining />} title="Aucune séance terminée" description="Vos séances apparaîtront ici une fois terminées." />
        ) : (
          <>
            <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-surface">
              {items.map((w) => (
                <li key={w.id}>
                  <Link
                    to={`/entrainement/historique/${w.id}`}
                    data-testid="history-item"
                    className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="truncate font-medium">{w.name}</span>
                        {w.new_records > 0 && (
                          <Badge tone="accent">
                            {w.new_records} record{w.new_records > 1 ? 's' : ''}
                          </Badge>
                        )}
                      </span>
                      <span className="block text-sm text-muted">
                        {formatDateWithYear(w.started_at)} · {formatTime(w.started_at)}
                      </span>
                      <WorkoutStats w={w} />
                    </span>
                    <IconChevronRight size={20} className="shrink-0 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
            {history.hasNextPage && (
              <Button
                variant="secondary"
                block
                loading={history.isFetchingNextPage}
                onClick={() => void history.fetchNextPage()}
                data-testid="history-load-more"
              >
                Charger plus
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
