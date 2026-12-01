import type { WorkoutSet } from '@shared/types';
import { cn } from '../../../lib/cn';
import { formatSetValue, stepReps, stepWeight, WEIGHT_STEP_KG } from '../../../lib/workoutLogic';
import { IconTrash } from '../../../components/icons';
import { NumInput } from './NumInput';

interface SetRowProps {
  set: WorkoutSet;
  /** Libellé du numéro (« 1 », « 2 »… ou « W » pour l'échauffement). */
  label: string;
  previous: { reps: number | null; weight_kg: number | null } | null;
  targetReps: number | null;
  onChange: (patch: Partial<WorkoutSet>) => void;
  onToggleDone: () => void;
  onToggleWarmup: () => void;
  onRemove: () => void;
}

const step =
  'flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-surface2 text-2xl font-bold text-text active:bg-border select-none';

function CheckIcon() {
  return (
    <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Ligne de série : numéro (tap = échauffement), précédent, charge / reps avec ±, validation. */
export function SetRow({ set, label, previous, targetReps, onChange, onToggleDone, onToggleWarmup, onRemove }: SetRowProps) {
  return (
    <li
      data-testid="set-row"
      data-done={set.done || undefined}
      className={cn('rounded-xl border p-1.5 transition-colors', set.done ? 'border-accent/40 bg-accent/10' : 'border-border bg-surface')}
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleWarmup}
          aria-label={set.is_warmup ? 'Série d’échauffement (toucher pour en faire une série de travail)' : `Série ${label} (toucher pour marquer comme échauffement)`}
          aria-pressed={set.is_warmup}
          data-testid="set-warmup"
          className={cn(
            'flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-lg font-bold tabular-nums',
            set.is_warmup ? 'bg-carbs/20 text-carbs' : 'bg-surface2 text-text',
          )}
        >
          {label}
        </button>
        <div className="min-w-0 flex-1 text-sm leading-tight">
          <span className="block text-xs uppercase tracking-wide text-muted">Précédent</span>
          <span className="block truncate tabular-nums text-muted" data-testid="set-previous">
            {formatSetValue(previous)}
          </span>
        </div>
        <button type="button" onClick={onRemove} aria-label="Supprimer la série" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg text-muted active:bg-surface2">
          <IconTrash size={20} />
        </button>
        <button
          type="button"
          onClick={onToggleDone}
          aria-label={set.done ? 'Annuler la validation de la série' : 'Valider la série'}
          aria-pressed={set.done}
          data-testid="set-done"
          className={cn(
            'flex h-14 w-16 shrink-0 items-center justify-center rounded-xl border-2',
            set.done ? 'border-accent bg-accent text-bg' : 'border-border bg-surface2 text-muted active:bg-border',
          )}
        >
          <CheckIcon />
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <div className="flex flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">Charge (kg)</span>
          <div className="flex items-center gap-0.5">
            <button type="button" className={step} aria-label="Diminuer la charge de 2,5 kg" onClick={() => onChange({ weight_kg: stepWeight(set.weight_kg, -WEIGHT_STEP_KG) })}>
              −
            </button>
            <NumInput
              value={set.weight_kg}
              onChange={(v) => onChange({ weight_kg: v })}
              decimals={2}
              max={1000}
              ariaLabel="Charge en kg"
              placeholder={previous?.weight_kg != null ? String(previous.weight_kg).replace('.', ',') : '0'}
              data-testid="set-weight"
            />
            <button type="button" className={step} aria-label="Augmenter la charge de 2,5 kg" onClick={() => onChange({ weight_kg: stepWeight(set.weight_kg, WEIGHT_STEP_KG) })}>
              +
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">Répétitions</span>
          <div className="flex items-center gap-0.5">
            <button type="button" className={step} aria-label="Retirer une répétition" onClick={() => onChange({ reps: stepReps(set.reps, -1) })}>
              −
            </button>
            <NumInput
              value={set.reps}
              onChange={(v) => onChange({ reps: v })}
              decimals={0}
              max={1000}
              ariaLabel="Répétitions"
              placeholder={targetReps !== null ? String(targetReps) : '0'}
              data-testid="set-reps"
            />
            <button type="button" className={step} aria-label="Ajouter une répétition" onClick={() => onChange({ reps: stepReps(set.reps, 1) })}>
              +
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}
