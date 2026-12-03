import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Dashboard } from '@shared/types';
import { useDashboard } from '../api/dashboard';
import { Button, Card, ErrorState, PageHeader, Spinner } from '../components';
import { WeightSheet } from '../components/body/WeightSheet';
import { CaloriesCard } from '../components/dashboard/CaloriesCard';
import { mealForTime } from '../components/dashboard/logic';
import { WaterCard } from '../components/dashboard/WaterCard';
import { WorkoutCard } from '../components/dashboard/WorkoutCard';
import { PlannedTodayCard } from '../components/batch/PlannedSlots';
import { IconPlus } from '../components/icons';
import { formatDelta } from '../lib/body';
import { formatDate, formatNumber, formatRelativeDay, todayISO } from '../lib/format';

export function TodayPage() {
  const date = todayISO();
  const dashboard = useDashboard(date);
  const [addingWeight, setAddingWeight] = useState(false);
  const addMealHref = `/journal/ajouter?date=${date}&repas=${mealForTime()}`;

  return (
    <>
      <PageHeader title="Aujourd'hui" subtitle={<span className="first-letter:uppercase">{formatDate(date)}</span>} />
      {dashboard.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : dashboard.isError ? (
        <ErrorState error={dashboard.error} onRetry={() => void dashboard.refetch()} />
      ) : (
        <div className="flex flex-col gap-4">
          {dashboard.data.targets ? (
            <CaloriesCard totals={dashboard.data.totals} targets={dashboard.data.targets} />
          ) : (
            <NoTargetsCard kcal={dashboard.data.totals.kcal} />
          )}
          <PlannedTodayCard date={date} />
          <WaterCard date={date} totalMl={dashboard.data.totals.water_ml} targetMl={dashboard.data.targets?.water_ml ?? null} />
          <WorkoutCard dashboard={dashboard.data} />
          <WeightCard dashboard={dashboard.data} onAdd={() => setAddingWeight(true)} />
          <Link
            to={addMealHref}
            data-testid="dash-add-meal"
            className="sticky z-10 inline-flex min-h-touch-lg w-full items-center justify-center gap-2 rounded-xl bg-accent-fill px-6 text-lg font-semibold text-on-accent shadow-lg shadow-black/40 active:bg-accent-fill/80"
            style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
          >
            <IconPlus size={22} />
            Ajouter un repas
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
  return (
    <Card title="Objectifs du jour">
      <div className="flex flex-col gap-3">
        <p className="text-muted">
          Configurez votre profil pour calculer vos objectifs de calories, de macronutriments et d’eau.
        </p>
        <p className="text-sm text-muted">
          Consommé aujourd’hui :{' '}
          <span className="font-semibold tabular-nums text-text" data-testid="dash-kcal-consumed">
            {formatNumber(kcal, 0)}
          </span>{' '}
          kcal
        </p>
        <Link
          to="/bienvenue"
          className="inline-flex min-h-touch items-center justify-center rounded-xl bg-accent-fill px-5 font-semibold text-on-accent"
          data-testid="dash-setup-profile"
        >
          Configurer mon profil
        </Link>
      </div>
    </Card>
  );
}

function WeightCard({ dashboard, onAdd }: { dashboard: Dashboard; onAdd: () => void }) {
  const latest = dashboard.latest_weight;
  const d7 = dashboard.weight_trend_7d_kg;
  return (
    <Card
      title="Poids"
      action={
        <Button variant="secondary" icon={<IconPlus size={20} />} onClick={onAdd} data-testid="today-weight-add">
          Pesée
        </Button>
      }
    >
      {latest ? (
        <Link to="/progres" className="flex items-end justify-between gap-3" aria-label="Voir l’évolution du poids">
          <div>
            <p className="flex items-baseline gap-1.5">
              <span className="text-4xl font-bold tabular-nums" data-testid="today-weight">
                {formatNumber(latest.weight_kg, 1)}
              </span>
              <span className="text-muted">kg</span>
            </p>
            <p className="text-sm text-muted">{formatRelativeDay(latest.date)}</p>
          </div>
          {d7 !== null && (
            <p className="text-end text-sm text-muted">
              <span className="block text-base font-semibold tabular-nums text-text">{formatDelta(d7)}</span>
              sur 7 jours
            </p>
          )}
        </Link>
      ) : (
        <p className="text-muted">Aucune pesée pour l’instant.</p>
      )}
    </Card>
  );
}
