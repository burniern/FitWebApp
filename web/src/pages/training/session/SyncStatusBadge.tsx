import { useTranslation } from 'react-i18next';
import { cn } from '../../../lib/cn';
import type { SyncStatus } from '../../../lib/workoutStore';

const DOTS: Record<SyncStatus, string> = {
  synced: 'bg-accent',
  pending: 'bg-carbs',
  offline: 'bg-carbs',
  error: 'bg-danger',
};

/** Indicateur discret de l'état de synchronisation de la séance. */
export function SyncStatusBadge({ status, title, className }: { status: SyncStatus; title?: string; className?: string }) {
  const { t } = useTranslation(['training', 'common']);
  return (
    <span
      role="status"
      data-testid="sync-status"
      data-status={status}
      title={title}
      className={cn('inline-flex items-center gap-1.5 text-xs text-muted', className)}
    >
      <span className={cn('h-2 w-2 shrink-0 rounded-full', DOTS[status])} aria-hidden="true" />
      {t(`sync.${status}`)}
    </span>
  );
}
