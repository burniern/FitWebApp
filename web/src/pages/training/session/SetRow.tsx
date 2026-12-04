import { useTranslation } from 'react-i18next';
import type { WorkoutSet } from '@shared/types';
import type { LoadSource } from '@shared/coach';
import { cn } from '../../../lib/cn';
import { kgText, stepDown, stepUp } from '../../../lib/coach';
import { formatSetValue, stepReps } from '../../../lib/workoutLogic';
import { weightNum, weightUnit } from '../../../lib/weight';
import { IconTrash } from '../../../components/icons';
import { NumInput } from './NumInput';
import { WeightInput } from './WeightInput';

interface SetRowProps {
  set: WorkoutSet;
  /** Libellé du numéro (« 1 », « 2 »… ou « É » pour l'échauffement). */
  label: string;
  previous: { reps: number | null; weight_kg: number | null } | null;
  targetReps: number | null;
  /** Charges réellement disponibles (équipement de l'exercice, sinon pas standard). */
  src: LoadSource;
  /** Mode grand confort : champs pleine largeur, textes non tronqués, moins d'options. */
  comfort?: boolean;
  onChange: (patch: Partial<WorkoutSet>) => void;
  onToggleDone: () => void;
  onToggleWarmup: () => void;
  onRemove: () => void;
}

const step =
  'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg bg-surface2 text-2xl font-bold text-text active:bg-border select-none';

export function CheckIcon({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  );
}

/** Libellés accessibles des boutons −/+ de la charge (écart affiché dans l'unité de l'utilisateur). */
export function useWeightStepLabels(weight: number | null, up: number | null, down: number | null): { up: string; down: string } {
  const { t } = useTranslation(['training', 'common']);
  return {
    up: up === null ? t('set.weightUpNone') : weight === null ? t('set.weightSetTo', { weight: kgText(up) }) : t('set.weightUp', { delta: kgText(up - weight) }),
    down: down === null ? t('set.weightDownNone') : t('set.weightDown', { delta: kgText((weight ?? 0) - down) }),
  };
}

/** Ligne de série : numéro (tap = échauffement), précédent, cible, charge / répétitions avec −/+, validation. */
export function SetRow({ set, label, previous, targetReps, src, comfort, onChange, onToggleDone, onToggleWarmup, onRemove }: SetRowProps) {
  const { t } = useTranslation(['training', 'common']);
  const up = stepUp(set.weight_kg, src);
  const down = stepDown(set.weight_kg, src);
  const labels = useWeightStepLabels(set.weight_kg, up, down);
  const hasTarget = set.target_reps != null || set.target_weight_kg != null;
  return (
    <li
      data-testid="set-row"
      data-done={set.done || undefined}
      className={cn('rounded-xl border p-1.5 transition-colors', set.done ? 'border-accent/40 bg-accent/10' : 'border-border bg-surface')}
    >
      <div className="flex items-center gap-2">
        {comfort ? (
          <span
            className={cn(
              'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg text-lg font-bold tabular-nums',
              set.is_warmup ? 'bg-carbs/20 text-carbs' : 'bg-surface2 text-text',
            )}
            data-testid="set-warmup"
          >
            <span aria-hidden="true">{label}</span>
            <span className="sr-only">{set.is_warmup ? t('set.warmup') : t('set.number', { n: label })}</span>
          </span>
        ) : (
          <button
            type="button"
            onClick={onToggleWarmup}
            aria-label={set.is_warmup ? t('set.warmupToggleOff') : t('set.warmupToggleOn', { n: label })}
            aria-pressed={set.is_warmup}
            data-testid="set-warmup"
            className={cn(
              'flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg text-lg font-bold tabular-nums',
              set.is_warmup ? 'bg-carbs/20 text-carbs' : 'bg-surface2 text-text',
            )}
          >
            {label}
          </button>
        )}
        <div className="min-w-0 flex-1 text-sm leading-tight">
          <span className="block text-xs uppercase tracking-wide text-muted">{t('set.previous')}</span>
          <span className="block break-words tabular-nums text-muted" data-testid="set-previous">
            {formatSetValue(previous)}
          </span>
          {hasTarget && (
            <span className="block break-words tabular-nums text-accent" data-testid="set-target">
              {t('set.target', { value: formatSetValue({ reps: set.target_reps ?? null, weight_kg: set.target_weight_kg ?? null }) })}
            </span>
          )}
        </div>
        {!comfort && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={t('set.remove')}
            className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-lg text-muted active:bg-surface2"
          >
            <IconTrash size={20} />
          </button>
        )}
        <button
          type="button"
          onClick={onToggleDone}
          aria-label={set.done ? t('set.undo') : t('set.validate')}
          aria-pressed={set.done}
          data-testid="set-done"
          className={cn(
            'flex shrink-0 items-center justify-center rounded-xl border-2',
            comfort ? 'h-16 w-20' : 'h-14 w-16',
            set.done ? 'border-accent-fill bg-accent-fill text-on-accent' : 'border-border bg-surface2 text-muted active:bg-border',
          )}
        >
          <CheckIcon size={comfort ? 32 : 28} />
        </button>
      </div>
      {/* Confort : un champ par ligne (charge puis répétitions) pour des chiffres jamais coupés. */}
      <div className={cn('mt-1.5 grid gap-1.5', comfort ? 'grid-cols-1' : 'grid-cols-2')}>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">{t('set.weightLabel', { unit: weightUnit() })}</span>
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              className={cn(step, 'disabled:opacity-40')}
              aria-label={labels.down}
              disabled={down === null}
              data-testid="set-weight-down"
              onClick={() => down !== null && onChange({ weight_kg: down })}
            >
              −
            </button>
            <WeightInput
              valueKg={set.weight_kg}
              onChangeKg={(v) => onChange({ weight_kg: v })}
              ariaLabel={t('set.weightAria', { unit: weightUnit() })}
              placeholder={previous?.weight_kg != null ? weightNum(previous.weight_kg) : '0'}
              data-testid="set-weight"
              className={comfort ? 'h-14' : undefined}
              textClass={comfort ? 'text-2xl' : undefined}
            />
            <button
              type="button"
              className={cn(step, 'disabled:opacity-40')}
              aria-label={labels.up}
              disabled={up === null}
              data-testid="set-weight-up"
              onClick={() => up !== null && onChange({ weight_kg: up })}
            >
              +
            </button>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">{t('set.repsLabel')}</span>
          <div className="flex items-center gap-0.5">
            <button type="button" className={step} aria-label={t('set.repsDown')} data-testid="set-reps-down" onClick={() => onChange({ reps: stepReps(set.reps, -1) })}>
              −
            </button>
            <NumInput
              value={set.reps}
              onChange={(v) => onChange({ reps: v })}
              decimals={0}
              max={1000}
              ariaLabel={t('set.repsAria')}
              placeholder={targetReps !== null ? String(targetReps) : '0'}
              data-testid="set-reps"
              className={comfort ? 'h-14' : undefined}
              textClass={comfort ? 'text-2xl' : undefined}
            />
            <button type="button" className={step} aria-label={t('set.repsUp')} data-testid="set-reps-up" onClick={() => onChange({ reps: stepReps(set.reps, 1) })}>
              +
            </button>
          </div>
        </div>
      </div>
    </li>
  );
}
