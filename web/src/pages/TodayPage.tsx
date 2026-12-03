import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Dashboard } from '@shared/types';
import { useDashboard } from '../api/dashboard';
import { Button, Card, ErrorState, PageHeader, Spinner, useWideLayout } from '../components';
import { WeightSheet } from '../components/body/WeightSheet';
import { CaloriesCard } from '../components/dashboard/CaloriesCard';
import { mealForTime } from '../components/dashboard/logic';
import { WaterCard } from '../components/dashboard/WaterCard';
import { WorkoutCard } from '../components/dashboard/WorkoutCard';
import { PlannedTodayCard } from '../components/batch/PlannedSlots';
import { IconPlus } from '../components/icons';
import { formatDate, formatQuantityValue, formatRelativeDay, todayISO } from '../lib/format';
import { displayUnit } from '../lib/units';

/** Écran pilote de l'i18n (phase 12) : toutes les chaînes viennent de `locales/<langue>/today.json`. */
export function TodayPage() {
  const { t } = useTranslation('today');
  const date = todayISO();
  const dashboard = useDashboard(date);
  const [addingWeight, setAddingWeight] = useState(false);
  const addMealHref = `/journal/ajouter?date=${date}&repas=${mealForTime()}`;
  // Tablette / PC : deux colonnes (énergie à gauche, eau / séance / poids à droite).
  useWideLayout();

  return (
    <>
      <PageHeader title={t('title')} subtitle={<span className="first-letter:uppercase">{formatDate(date)}</span>} />
      {dashboard.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : dashboard.isError ? (
        <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-4">
            {dashboard.data.targets ? (
              <CaloriesCard totals={dashboard.data.totals} targets={dashboard.data.targets} />
            ) : (
              <NoTargetsCard kcal={dashboard.data.totals.kcal} />
            )}
            <PlannedTodayCard date={date} />
          </div>
          <div className="flex flex-col gap-4">
            <WaterCard date={date} totalMl={dashboard.data.totals.water_ml} targetMl={dashboard.data.targets?.water_ml ?? null} />
            <WorkoutCard dashboard={dashboard.data} />
            <WeightCard dashboard={dashboard.data} onAdd={() => setAddingWeight(true)} />
          </div>
          <Link
            to={addMealHref}
            data-testid="dash-add-meal"
            className="sticky z-10 inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent shadow-lg shadow-black/40 hover:bg-accent-fill/90 active:bg-accent-fill/80 lg:col-span-2 lg:mx-auto lg:max-w-md"
            style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
          >
            <IconPlus size={22} />
            {t('addMeal')}
          </Link>
        </div>
      )}
      <WeightSheet
        open={addingWeight}
        onClose={() => setAddingWeight(false)}
        weights={dashboard.data?.latest_weight ? [dashboard.data.latest_weight] : undefined}
      />
    </>
  );
}

function NoTargetsCard({ kcal }: { kcal: number }) {
  const { t } = useTranslation('today');
  return (
    <Card title={t('noTargets.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-muted">{t('noTargets.text')}</p>
        <p className="text-sm text-muted">
          {t('noTargets.consumed')}{' '}
          <span className="font-semibold tabular-nums text-text" data-testid="dash-kcal-consumed">
            {formatQuantityValue('energy', kcal, 0)}
          </span>{' '}
          {displayUnit('energy')}
        </p>
        <Link
          to="/bienvenue"
          className="inline-flex min-h-touch items-center justify-center rounded-xl bg-accent-fill px-5 font-semibold text-on-accent hover:bg-accent-fill/90"
          data-testid="dash-setup-profile"
        >
          {t('noTargets.setup')}
        </Link>
      </div>
    </Card>
  );
}

/** « +1,2 kg » / « −0,6 lb » (variation de poids dans l'unité de l'utilisateur). */
function formatWeightDelta(kg: number): string {
  const abs = formatQuantityValue('weight', Math.abs(kg), 1);
  const unit = displayUnit('weight');
  if (/^0([.,]0)?$/.test(abs)) return `0 ${unit}`;
  return `${kg > 0 ? '+' : '−'}${abs} ${unit}`;
}

function WeightCard({ dashboard, onAdd }: { dashboard: Dashboard; onAdd: () => void }) {
  const { t } = useTranslation('today');
  const latest = dashboard.latest_weight;
  const d7 = dashboard.weight_trend_7d_kg;
  return (
    <Card
      title={t('weight.title')}
      action={
        <Button variant="secondary" icon={<IconPlus size={20} />} onClick={onAdd} data-testid="today-weight-add">
          {t('weight.add')}
        </Button>
      }
    >
      {latest ? (
        <Link to="/progres" className="flex items-end justify-between gap-3 rounded-xl" aria-label={t('weight.seeTrend')}>
          <div>
            <p className="flex items-baseline gap-1.5">
              <span className="text-4xl font-bold tabular-nums" data-testid="today-weight">
                {formatQuantityValue('weight', latest.weight_kg, 1)}
              </span>
              <span className="text-muted">{displayUnit('weight')}</span>
            </p>
            <p className="text-sm text-muted">{formatRelativeDay(latest.date)}</p>
          </div>
          {d7 !== null && (
            <p className="text-end text-sm text-muted">
              <span className="block text-base font-semibold tabular-nums text-text">{formatWeightDelta(d7)}</span>
              {t('weight.over7Days')}
            </p>
          )}
        </Link>
      ) : (
        <p className="text-muted">{t('weight.none')}</p>
      )}
    </Card>
  );
}
