import type { WorkoutSet } from '@shared/types';
import type { LoadSource } from '@shared/coach';
import { cn } from '../../../lib/cn';
import { kgText, num, stepDown, stepUp } from '../../../lib/coach';
import { formatSetValue, stepReps } from '../../../lib/workoutLogic';
import { IconTrash } from '../../../components/icons';
import { NumInput } from './NumInput';

interface SetRowProps {
  set: WorkoutSet;
  /** Libellé du numéro (« 1 », « 2 »… ou « W » pour l'échauffement). */
  label: string;
  previous: { reps: number | null; weight_kg: number | null } | null;
  targetReps: number | null;
  /** Charges réellement disponibles (équipement de l'exercice, sinon pas standard). */
  src: LoadSource;
  onChange: (patch: Partial<WorkoutSet>) => void;
  onToggleDone: () => void;
  onToggleWarmup: () => void;
  onRemove: () => void;
}

const step =
  'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg bg-surface2 text-2xl font-bold text-text active:bg-border select-none';

function CheckIcon() {
  return (
    <svg width={28} height={28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Ligne de série : numéro (tap = échauffement), précédent, charge / reps avec ±, validation. */
export function SetRow({ set, label, previous, targetReps, src, onChange, onToggleDone, onToggleWarmup, onRemove }: SetRowProps) {
  const up = stepUp(set.weight_kg, src);
  const down = stepDown(set.weight_kg, src);
  const upLabel = up === null ? 'Augmenter la charge (aucune charge supérieure disponible)' : set.weight_kg === null ? `Charge : ${kgText(up)}` : `Augmenter la charge de ${num(up - set.weight_kg)} kg`;
  const downLabel =
    down === null ? 'Diminuer la charge (aucune charge inférieure disponible)' : `Diminuer la charge de ${num((set.weight_kg ?? 0) - down)} kg`;
  const hasTarget = set.target_reps != null || set.target_weight_kg != null;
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
            'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg text-lg font-bold tabular-nums',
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
          {hasTarget && (
            <span className="block truncate tabular-nums text-accent" data-testid="set-target">
              Cible : {formatSetValue({ reps: set.target_reps ?? null, weight_kg: set.target_weight_kg ?? null })}
            </span>
          )}
        </div>
        <button type="button" onClick={onRemove} aria-label="Supprimer la série" className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg text-muted active:bg-surface2">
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
            set.done ? 'border-accent-fill bg-accent-fill text-on-accent' : 'border-border bg-surface2 text-muted active:bg-border',
          )}
        >
          <CheckIcon />
        </button>
      </div>
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <div className="flex flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">Charge (kg)</span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              className={cn(step, 'disabled:opacity-40')}
              aria-label={downLabel}
              disabled={down === null}
              data-testid="set-weight-down"
              onClick={() => down !== null && onChange({ weight_kg: down })}
            >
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
            <button
              type="button"
              className={cn(step, 'disabled:opacity-40')}
              aria-label={upLabel}
              disabled={up === null}
              data-testid="set-weight-up"
              onClick={() => up !== null && onChange({ weight_kg: up })}
            >
              +
            </button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">Répétitions</span>
          <div className="flex items-center gap-0.5">
            <button type="button" className={step} aria-label="Retirer une répétition" data-testid="set-reps-down" onClick={() => onChange({ reps: stepReps(set.reps, -1) })}>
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
            <button type="button" className={step} aria-label="Ajouter une répétition" data-testid="set-reps-up" onClick={() => onChange({ reps: stepReps(set.reps, 1) })}>
              +
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}
