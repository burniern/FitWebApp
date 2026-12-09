import { useCallback, useState } from 'react';
import type { Exercise, Program, WorkoutTemplate } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useStartWorkout } from '../../../api/workouts';
import { useToast } from '../../../components';
import i18n from '../../../i18n';

export type HubStart =
  | { kind: 'empty' }
  | { kind: 'template'; template: WorkoutTemplate; exercises?: Exercise[] }
  | { kind: 'program'; program: Program; dayIndex: number; exercises?: Exercise[] };

/** Clé identifiant le démarrage en cours (pour n'afficher le chargement que sur le bon bouton). */
export const startKey = (s: HubStart): string =>
  s.kind === 'empty' ? 'empty' : s.kind === 'template' ? `template-${s.template.id}` : `program-${s.program.id}-${s.dayIndex}`;

/** Démarrage d'une séance depuis le hub (vide, modèle, jour de programme) via `useStartWorkout`. */
export function useHubStart(): { start: (s: HubStart) => void; pendingKey: string | null } {
  const { start: startWorkout } = useStartWorkout();
  const toast = useToast();
  const [pendingKey, setPendingKey] = useState<string | null>(null);

  const start = useCallback(
    (s: HubStart) => {
      setPendingKey(startKey(s));
      const opts =
        s.kind === 'empty'
          ? { name: i18n.t('training:hub.freeSession') }
          : s.kind === 'template'
            ? {
                name: s.template.name,
                template: s.template.exercises,
                groups: s.template.groups,
                template_id: s.template.id,
                exercises: s.exercises,
              }
            : {
                name: s.program.days[s.dayIndex]?.name ?? s.program.name,
                template: s.program.days[s.dayIndex]?.exercises ?? [],
                groups: s.program.days[s.dayIndex]?.groups,
                program_id: s.program.id,
                program_day_index: s.dayIndex,
                exercises: s.exercises,
              };
      startWorkout(opts)
        .catch((e: unknown) => toast.show(errorMessage(e), { variant: 'error' }))
        .finally(() => setPendingKey(null));
    },
    [startWorkout, toast],
  );

  return { start, pendingKey };
}
