import { useState } from 'react';
import type { CoachSuggestion, GymEquipment, LastPerformance, WorkoutSet } from '@shared/types';
import type { LoadSource } from '@shared/coach';
import { BottomSheet, Button } from '../../../components';
import { ExerciseThumb } from '../../../components/training';
import { IconInfo, IconPlus, IconTrash } from '../../../components/icons';
import { formatDuration } from '../../../lib/format';
import { formatLastPerformance, parseTargetReps, pickLastSet, type ExerciseBlock, type PlanEntry } from '../../../lib/workoutLogic';
import type { ExerciseInfo } from '../../../lib/workoutStore';
import { CoachPanel } from './CoachPanel';
import { SetRow } from './SetRow';

export interface ExerciseCardProps {
  block: ExerciseBlock;
  info?: ExerciseInfo;
  last: LastPerformance | null | undefined;
  plan?: PlanEntry;
  /** Phase 11 : suggestion du coach, équipements du lieu, équipement retenu et charges disponibles. */
  suggestion?: CoachSuggestion;
  equipment: GymEquipment[];
  equipmentId: number | null;
  src: LoadSource;
  onChangeEquipment: (equipmentId: number | null) => void;
  isFirst: boolean;
  isLast: boolean;
  onShowInfo: () => void;
  onChangeSet: (setId: string, patch: Partial<WorkoutSet>) => void;
  onToggleDone: (setId: string) => void;
  onToggleWarmup: (setId: string) => void;
  onRemoveSet: (setId: string) => void;
  onAddSet: () => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
}

function MoreIcon() {
  return (
    <svg width={24} height={24} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </svg>
  );
}

/** Carte d'un exercice de la séance : en-tête, « dernière fois », séries. */
export function ExerciseCard(p: ExerciseCardProps) {
  const { block, info, last, plan } = p;
  const [menu, setMenu] = useState(false);
  const name = info?.name ?? 'Exercice';
  const lastLabel = formatLastPerformance(last);
  const target = parseTargetReps(plan?.reps);
  const range = plan?.reps ?? (p.suggestion ? `${p.suggestion.target.rep_min}-${p.suggestion.target.rep_max}` : null);
  let working = 0;
  const done = block.sets.filter((s) => s.done && !s.is_warmup).length;
  const total = block.sets.filter((s) => !s.is_warmup).length;

  return (
    <section data-testid="session-exercise" className="rounded-2xl bg-surface p-1.5 pt-2" aria-label={name}>
      <div className="flex items-center gap-2 px-1.5">
        <button type="button" onClick={p.onShowInfo} className="flex min-h-touch-lg min-w-0 flex-1 items-center gap-3 text-start" aria-label={`${name} : consignes et images`}>
          <ExerciseThumb src={info?.images[0]} name={name} size={52} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-lg font-semibold leading-tight">{name}</span>
            <span className="block text-sm tabular-nums text-muted">
              {done}/{total} série{total > 1 ? 's' : ''}
              {range ? ` · objectif ${range}` : ''}
              {plan?.rest_s ? ` · repos ${formatDuration(plan.rest_s)}` : ''}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMenu(true)}
          aria-label={`Options de l’exercice ${name}`}
          data-testid="exercise-menu"
          className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted active:bg-surface2"
        >
          <MoreIcon />
        </button>
      </div>
      <p className="px-1.5 pb-2 pt-1 text-sm text-muted" data-testid="exercise-last">
        {lastLabel ? (
          <>
            Dernière fois : <span className="tabular-nums text-text">{lastLabel}</span>
          </>
        ) : (
          'Première fois sur cet exercice'
        )}
      </p>
      {plan?.notes && <p className="px-1.5 pb-2 text-sm italic text-muted">{plan.notes}</p>}
      <CoachPanel
        exerciseName={name}
        suggestion={p.suggestion}
        block={block.sets}
        equipment={p.equipment}
        equipmentId={p.equipmentId}
        src={p.src}
        onChangeEquipment={p.onChangeEquipment}
      />
      <ol className="flex flex-col gap-1.5">
        {block.sets.map((s) => {
          const idx = s.is_warmup ? -1 : working++;
          return (
            <SetRow
              key={s.id}
              set={s}
              label={s.is_warmup ? 'W' : String(idx + 1)}
              previous={s.is_warmup ? null : pickLastSet(last, idx)}
              targetReps={s.target_reps ?? target}
              src={p.src}
              onChange={(patch) => p.onChangeSet(s.id, patch)}
              onToggleDone={() => p.onToggleDone(s.id)}
              onToggleWarmup={() => p.onToggleWarmup(s.id)}
              onRemove={() => p.onRemoveSet(s.id)}
            />
          );
        })}
      </ol>
      <Button variant="ghost" block className="mt-1 text-accent" icon={<IconPlus size={20} />} onClick={p.onAddSet} data-testid="set-add">
        Ajouter une série
      </Button>

      <BottomSheet open={menu} onClose={() => setMenu(false)} title={name}>
        <div className="flex flex-col gap-2 pb-2">
          <Button
            variant="secondary"
            block
            icon={<IconInfo size={20} />}
            onClick={() => {
              setMenu(false);
              p.onShowInfo();
            }}
          >
            Consignes et images
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              disabled={p.isFirst}
              onClick={() => {
                p.onMove(-1);
                setMenu(false);
              }}
              data-testid="exercise-move-up"
            >
              ↑ Monter
            </Button>
            <Button
              variant="secondary"
              disabled={p.isLast}
              onClick={() => {
                p.onMove(1);
                setMenu(false);
              }}
              data-testid="exercise-move-down"
            >
              ↓ Descendre
            </Button>
          </div>
          <Button
            variant="danger"
            block
            icon={<IconTrash size={20} />}
            onClick={() => {
              setMenu(false);
              p.onRemove();
            }}
            data-testid="exercise-remove"
          >
            Retirer l’exercice
          </Button>
        </div>
      </BottomSheet>
    </section>
  );
}
