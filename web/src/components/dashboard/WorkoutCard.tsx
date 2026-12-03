import { Link } from 'react-router-dom';
import type { Dashboard } from '@shared/types';
import { formatDuration, formatTime } from '../../lib/format';
import { Card } from '../Card';
import { IconTraining } from '../icons';

const LINK_BUTTON =
  'inline-flex min-h-touch w-full items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors';

/** Carte Entraînement : séance en cours, prochain jour du programme actif ou démarrage libre. */
export function WorkoutCard({ dashboard }: { dashboard: Pick<Dashboard, 'active_workout' | 'next_program_day' | 'workouts_this_week'> }) {
  const { active_workout: active, next_program_day: next, workouts_this_week: count } = dashboard;
  const weekLabel = `${count} séance${count > 1 ? 's' : ''} cette semaine`;
  return (
    <Card
      title="Entraînement"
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
              En cours depuis {formatTime(active.started_at)} · {active.set_count} série{active.set_count > 1 ? 's' : ''}
              {active.duration_s !== null ? ` · ${formatDuration(active.duration_s)}` : ''}
            </span>
          </p>
          <Link to="/entrainement/seance" className={`${LINK_BUTTON} bg-accent-fill text-on-accent active:bg-accent-fill/80`} data-testid="dash-workout">
            <IconTraining size={20} />
            Reprendre la séance
          </Link>
        </div>
      ) : next ? (
        <div className="flex flex-col gap-3">
          <p>
            <span className="block text-sm text-muted">{next.program_name}</span>
            <span className="font-semibold">Prochaine séance : {next.day_name}</span>
          </p>
          <Link to="/entrainement" className={`${LINK_BUTTON} bg-accent-fill text-on-accent active:bg-accent-fill/80`} data-testid="dash-workout">
            <IconTraining size={20} />
            Démarrer cette séance
          </Link>
        </div>
      ) : (
        <Link
          to="/entrainement"
          className={`${LINK_BUTTON} border border-border bg-surface2 text-text active:bg-border`}
          data-testid="dash-workout"
        >
          <IconTraining size={20} />
          Démarrer une séance
        </Link>
      )}
    </Card>
  );
}
