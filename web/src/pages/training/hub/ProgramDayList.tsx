import { useTranslation } from 'react-i18next';
import type { Exercise, TemplateExercise } from '@shared/types';
import { ExerciseThumb } from '../../../components/training';
import { formatPrescription } from './labels';

/** Liste lecture seule des exercices d'un jour / modèle : vignette, nom, séries × reps, repos, notes. */
export function PrescriptionList({
  exercises,
  map,
  compact,
}: {
  exercises: ReadonlyArray<TemplateExercise>;
  map: Map<string, Exercise>;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-2">
      {exercises.map((e, i) => {
        const ex = map.get(e.exercise_id);
        const name = ex?.name ?? t('loading');
        return (
          <li key={`${e.exercise_id}-${i}`} className="flex items-center gap-3">
            {!compact && <ExerciseThumb src={ex?.images[0]} name={name} size={40} />}
            <span className="min-w-0 flex-1">
              <span className="block break-words font-medium">{name}</span>
              <span className="block text-sm tabular-nums text-muted">
                {formatPrescription(e)}
                {e.notes ? ` · ${e.notes}` : ''}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
