import { Link } from 'react-router-dom';
import type { Dashboard } from '@shared/types';
import { useTranslation } from 'react-i18next';
import { formatDuration, formatTime } from '../../lib/format';
import { Card } from '../Card';
import { IconTraining } from '../icons';

const LINK_BUTTON =
  'inline-flex min-h-touch w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors';

/** Carte Entraînement : séance en cours, prochain jour du programme actif ou démarrage libre. */
export function WorkoutCard({ dashboard }: { dashboard: Pick<Dashboard, 'active_workout' | 'next_program_day' | 'workouts_this_week'> }) {
  const { active_workout: active, next_program_day: next, workouts_this_week: count } = dashboard;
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
    </Card>
  );
}
