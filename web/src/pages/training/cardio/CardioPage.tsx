import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CardioActivity } from '@shared/types';
import { useCardioList, useCardioStats } from '../../../api/cardio';
import { ErrorState, PageHeader, useWideLayout } from '../../../components';
import { IconPlus } from '../../../components/icons';
import { CARDIO_ORDER, activityLabel, useCardioStore } from '../../../lib/cardio';
import { ChipGroup, LinkButton, LoadingBlock } from '../hub/ui';
import { CardioHistory, ProgressChart, RecordsCard, StopwatchCard, WeekSummary } from './CardioWidgets';

type Filter = CardioActivity | 'all';

/**
 * `/entrainement/cardio` : saisie (rapide ou après coup), chronomètre, résumé de la semaine, records, progression
 * et historique, filtrables par activité. Les séances saisies hors ligne apparaissent tout de suite (« en attente »).
 */
export function CardioPage() {
  const { t } = useTranslation(['training', 'common']);
  const [filter, setFilter] = useState<Filter>('all');
  const activity = filter === 'all' ? null : filter;
  const list = useCardioList(activity);
  const stats = useCardioStats(activity, 8);
  const allStats = useCardioStats(null, 8);
  const local = useCardioStore();
  useWideLayout();

  const pendingIds = useMemo(() => new Set(local.pending.map((p) => p.id)), [local.pending]);
  const sessions = useMemo(() => {
    const deleted = new Set(local.deleted);
    const server = (list.data ?? []).filter((s) => !deleted.has(s.id) && !pendingIds.has(s.id));
    const mine = local.pending.filter((p) => !activity || p.activity === activity);
    return [...mine, ...server].sort((a, b) => b.started_at.localeCompare(a.started_at));
  }, [list.data, local.pending, local.deleted, pendingIds, activity]);

  // Activités pratiquées (filtre) : toujours au moins l'activité choisie.
  const practiced = useMemo(() => {
    const set = new Set<CardioActivity>((allStats.data?.records ?? []).map((r) => r.activity));
    for (const p of local.pending) set.add(p.activity);
    if (activity) set.add(activity);
    return CARDIO_ORDER.filter((a) => set.has(a));
  }, [allStats.data, local.pending, activity]);

  return (
    <>
      <PageHeader title={t('cardio.title')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          <LinkButton to="/entrainement/cardio/nouveau" variant="primary" className="min-h-[72px] w-full text-lg" data-testid="cardio-add">
            <IconPlus size={24} />
            {t('cardio.add')}
          </LinkButton>
          <StopwatchCard />
          {stats.data && <WeekSummary weeks={stats.data.weeks} />}
          {stats.data && <ProgressChart stats={stats.data} activity={activity} />}
        </div>
        <div className="flex flex-col gap-4">
          {practiced.length > 1 && (
            <ChipGroup
              label={t('cardio.filter')}
              options={[{ value: 'all' as Filter, label: t('cardio.filterAll') }, ...practiced.map((a) => ({ value: a as Filter, label: activityLabel(a) }))]}
              value={filter}
              onToggle={setFilter}
              testIdPrefix="cardio-filter"
            />
          )}
          {stats.isError ? (
            <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />
          ) : stats.data ? (
            <RecordsCard records={stats.data.records} />
          ) : null}
          <h2 className="text-lg font-semibold">{t('cardio.history.title')}</h2>
          {list.isPending && local.pending.length === 0 ? (
            <LoadingBlock />
          ) : list.isError && sessions.length === 0 ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <CardioHistory sessions={sessions} pendingIds={pendingIds} />
          )}
        </div>
      </div>
    </>
  );
}
