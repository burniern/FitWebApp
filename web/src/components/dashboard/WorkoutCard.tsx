import { Link } from 'react-router-dom';
import type { Dashboard } from '@shared/types';
import { useTranslation } from 'react-i18next';
import { activityLabel } from '../../lib/cardio';
import { formatDistance, formatDuration, formatKcal, formatTime } from '../../lib/format';
import { Card } from '../Card';
import { IconTraining } from '../icons';

const LINK_BUTTON =
  'inline-flex min-h-touch w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors';

/** Cardio du jour (phase 18) : séances et énergie estimée (jamais ajoutée d'office à l'objectif). */
function CardioToday({ cardio }: { cardio: Dashboard['cardio'] }) {
  const { t } = useTranslation('today');
  return (
    <div className="mb-3 rounded-xl bg-surface2 px-3 py-2" data-testid="dash-cardio">
      <ul className="flex flex-col gap-1">
        {cardio.sessions.map((s) => (
          <li key={s.id}>
            <Link to={`/entrainement/cardio/${s.id}`} className="flex min-h-touch flex-wrap items-center gap-x-2 font-medium">
              <span>{activityLabel(s.activity)}</span>
              <span className="text-sm tabular-nums text-muted">
                {[formatDuration(s.duration_s), s.distance_m ? formatDistance(s.distance_m) : null].filter(Boolean).join(' · ')}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {cardio.energy_kcal > 0 && (
        <p className="text-sm tabular-nums text-muted" data-testid="dash-cardio-energy">
          {t('workout.cardioEnergy', { energy: formatKcal(cardio.energy_kcal) })}
        </p>
      )}
    </div>
  );
}

/** Carte Entraînement : séance en cours, prochain jour du programme actif ou démarrage libre ; cardio du jour. */
export function WorkoutCard({
  dashboard,
}: {
  dashboard: Pick<Dashboard, 'active_workout' | 'next_program_day' | 'workouts_this_week'> & Partial<Pick<Dashboard, 'cardio'>>;
}) {
  const { active_workout: active, next_program_day: next, workouts_this_week: count, cardio } = dashboard;
  const { t } = useTranslation('today');
  const weekLabel = t('workout.thisWeek', { count });
  return (
    <Card
      title={t('workout.title')}
      action={
        <span className="text-sm tabular-nums text-muted" data-testid="dash-workouts-week">
          {weekLabel}
        </span>
      }
    >
      {cardio && cardio.sessions.length > 0 && <CardioToday cardio={cardio} />}
      {active ? (
        <div className="flex flex-col gap-3">
          <p>
            <span className="block font-semibold">{active.name}</span>
            <span className="text-sm text-muted">
              {t('workout.inProgressSince', { time: formatTime(active.started_at) })} · {t('workout.sets', { count: active.set_count })}
              {active.duration_s !== null ? ` · ${formatDuration(active.duration_s)}` : ''}
            </span>
          </p>
          <Link to="/entrainement/seance" className={`${LINK_BUTTON} bg-accent-fill text-on-accent active:bg-accent-fill/80`} data-testid="dash-workout">
            <IconTraining size={20} />
            {t('workout.resume')}
          </Link>
        </div>
      ) : next ? (
        <div className="flex flex-col gap-3">
          <p>
            <span className="block text-sm text-muted">{next.program_name}</span>
            <span className="font-semibold">{t('workout.next', { day: next.day_name })}</span>
          </p>
          <Link to="/entrainement" className={`${LINK_BUTTON} bg-accent-fill text-on-accent active:bg-accent-fill/80`} data-testid="dash-workout">
            <IconTraining size={20} />
            {t('workout.startThis')}
          </Link>
        </div>
      ) : (
        <Link
          to="/entrainement"
          className={`${LINK_BUTTON} border border-border bg-surface2 text-text active:bg-border`}
          data-testid="dash-workout"
        >
          <IconTraining size={20} />
          {t('workout.start')}
        </Link>
      )}
      <Link to="/entrainement/cardio/nouveau" className={`${LINK_BUTTON} mt-2 text-accent active:bg-surface2`} data-testid="dash-cardio-add">
        {t('workout.addCardio')}
      </Link>
    </Card>
  );
}
