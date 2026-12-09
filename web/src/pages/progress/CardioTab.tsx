import { useTranslation } from 'react-i18next';
import { useCardioStats } from '../../api/cardio';
import { EmptyState, ErrorState } from '../../components';
import { IconTraining } from '../../components/icons';
import { LinkButton, LoadingBlock } from '../training/hub/ui';
import { ProgressChart, RecordsCard, WeekSummary } from '../training/cardio/CardioWidgets';

/** Progrès → Cardio (phase 18) : semaines (distance, durée), progression par séance et records. */
export function CardioTab() {
  const { t } = useTranslation(['progress', 'training']);
  const stats = useCardioStats(null, 12);
  if (stats.isPending) return <LoadingBlock />;
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />;
  if (stats.data.records.length === 0) {
    return (
      <EmptyState
        icon={<IconTraining />}
        title={t('training:cardio.history.emptyTitle')}
        description={t('training:cardio.history.emptyText')}
        action={
          <LinkButton to="/entrainement/cardio/nouveau" variant="primary" className="w-full">
            {t('training:cardio.add')}
          </LinkButton>
        }
      />
    );
  }
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start" data-testid="progress-cardio">
      <div className="flex flex-col gap-4">
        <WeekSummary weeks={stats.data.weeks} />
        <ProgressChart stats={stats.data} activity={null} />
      </div>
      <div className="flex flex-col gap-4">
        <RecordsCard records={stats.data.records} />
        <LinkButton to="/entrainement/cardio" className="w-full">
          {t('cardioOpen')}
        </LinkButton>
      </div>
    </div>
  );
}
