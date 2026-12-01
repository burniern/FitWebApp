import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useProfile, useWeights } from '../api/hooks';
import { Button, Card, ErrorState, PageHeader, Spinner, TargetsSummary } from '../components';
import { WeightSheet } from '../components/body/WeightSheet';
import { IconPlus } from '../components/icons';
import { formatDelta, weightChange } from '../lib/body';
import { formatDate, formatNumber, formatRelativeDay, todayISO } from '../lib/format';

export function TodayPage() {
  const profile = useProfile();
  const weights = useWeights();
  const [adding, setAdding] = useState(false);
  const latest = weights.data?.[0];
  const d7 = weights.data ? weightChange(weights.data, 7) : null;

  return (
    <>
      <PageHeader title="Aujourd'hui" subtitle={formatDate(todayISO())} />
      <div className="flex flex-col gap-4">
        <Card title="Objectifs du jour">
          {profile.isPending ? (
            <div className="flex justify-center py-8 text-accent">
              <Spinner />
            </div>
          ) : profile.isError ? (
            <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
          ) : profile.data ? (
            <TargetsSummary targets={profile.data.targets} showPct={false} />
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-muted">Configurez votre profil pour calculer vos objectifs.</p>
              <Link to="/bienvenue" className="font-semibold text-accent">
                Configurer mon profil
              </Link>
            </div>
          )}
        </Card>

        <Card
          title="Poids"
          action={
            <Button
              variant="secondary"
              icon={<IconPlus size={20} />}
              onClick={() => setAdding(true)}
              data-testid="today-weight-add"
            >
              Pesée
            </Button>
          }
        >
          {weights.isPending ? (
            <div className="flex justify-center py-4 text-accent">
              <Spinner />
            </div>
          ) : weights.isError ? (
            <ErrorState error={weights.error} onRetry={() => void weights.refetch()} />
          ) : latest ? (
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
                <p className="text-right text-sm text-muted">
                  <span className="block text-base font-semibold tabular-nums text-text">{formatDelta(d7)}</span>
                  sur 7 jours
                </p>
              )}
            </Link>
          ) : (
            <p className="text-muted">Aucune pesée pour l’instant.</p>
          )}
        </Card>
      </div>
      <WeightSheet open={adding} onClose={() => setAdding(false)} weights={weights.data} />
    </>
  );
}
