import { cn } from '../../../lib/cn';
import type { SyncStatus } from '../../../lib/workoutStore';

const LABELS: Record<SyncStatus, string> = {
  synced: 'Synchronisé',
  pending: 'En attente de synchro',
  offline: 'Hors ligne · enregistré sur l’appareil',
  error: 'Échec de synchro',
};

const DOTS: Record<SyncStatus, string> = {
  synced: 'bg-accent-fill',
  pending: 'bg-carbs',
  offline: 'bg-carbs',
  error: 'bg-danger',
};

/** Indicateur discret de l'état de synchronisation de la séance. */
export function SyncStatusBadge({ status, title }: { status: SyncStatus; title?: string }) {
  return (
    <span role="status" data-testid="sync-status" data-status={status} title={title} className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={cn('h-2 w-2 rounded-full', DOTS[status])} aria-hidden="true" />
      {LABELS[status]}
    </span>
  );
}
