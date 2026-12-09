import { useTranslation } from 'react-i18next';
import type { Exercise, ExerciseGroup, TemplateExercise } from '@shared/types';
import { groupLabel } from '@shared/groups';
import { ExerciseThumb } from '../../../components/training';
import { formatGroup, formatPrescription } from './labels';

/** Liste lecture seule des exercices d'un jour / modèle : vignette, nom, séries × reps, repos, notes. */
export function PrescriptionList({
  exercises,
  map,
  compact,
  groups,
}: {
  exercises: ReadonlyArray<TemplateExercise>;
  map: Map<string, Exercise>;
  compact?: boolean;
  /** Phase 20 : supersets / circuits (libellés A1, A2… et ligne du groupe). */
  groups?: ReadonlyArray<ExerciseGroup>;
}) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col gap-2">
      {exercises.map((e, i) => {
        const ex = map.get(e.exercise_id);
        const name = ex?.name ?? t('loading');
        const group = e.group ? groups?.find((g) => g.key === e.group) : undefined;
        const first = group ? exercises.findIndex((x) => x.group === group.key) : -1;
        return (
          <li
            key={`${e.exercise_id}-${i}`}
            className={group ? 'flex flex-col gap-1 border-s-4 border-accent/60 ps-2' : 'flex items-center gap-3'}
          >
            {group && first === i && (
              <span className="text-sm font-semibold tabular-nums text-accent" data-testid="prescription-group">
                {formatGroup(group)}
              </span>
            )}
            <span className="flex items-center gap-3">
              {group && (
                <span className="shrink-0 rounded-lg bg-accent/15 px-2 py-0.5 text-sm font-bold tabular-nums text-accent">
                  {groupLabel(group.key, i - first)}
                </span>
              )}
              {!compact && <ExerciseThumb src={ex?.images[0]} name={name} size={40} />}
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium">{name}</span>
                <span className="block text-sm tabular-nums text-muted">
                  {group ? e.reps : formatPrescription(e)}
                  {e.notes ? ` · ${e.notes}` : ''}
                </span>
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
