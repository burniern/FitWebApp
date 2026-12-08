import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExerciseMeasure, WorkoutSet } from '@shared/types';
import { TIME_STEP_S, type LoadSource } from '@shared/coach';
import { cn } from '../../../lib/cn';
import { kgText, stepDown, stepUp } from '../../../lib/coach';
import { playBeep } from '../../../lib/sound';
import { formatHold, formatSetValue, isTimedSet, stepReps, type SetValue } from '../../../lib/workoutLogic';
import { weightNum, weightUnit } from '../../../lib/weight';
import { IconTrash } from '../../../components/icons';
import { NumInput } from './NumInput';
import { WeightInput } from './WeightInput';

interface SetRowProps {
  set: WorkoutSet;
  /** Libellé du numéro (« 1 », « 2 »… ou « É » pour l'échauffement). */
  label: string;
  previous: SetValue | null;
  targetReps: number | null;
  /** Phase 18 : mesure de l'exercice (répétitions ou durée) et charge possible (false : exercice doux, sans charge). */
  measure?: ExerciseMeasure;
  loadable?: boolean;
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

const stepDuration = (v: number | null, delta: number): number => Math.max(0, Math.min(3600, (v ?? 0) + delta));

/**
 * Minuteur d'une série au temps (phase 18) : compte à rebours de la durée visée, bip à la fin, durée enregistrée
 * et série validée. « Arrêter » enregistre le temps tenu.
 */
export function HoldTimer({ seconds, comfort, disabled, onStop }: { seconds: number; comfort?: boolean; disabled?: boolean; onStop: (held: number, finished: boolean) => void }) {
  const { t } = useTranslation(['training', 'common']);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const done = useRef(false);
  const elapsed = startedAt === null ? 0 : Math.min(seconds, Math.floor((now - startedAt) / 1000));
  const remaining = Math.max(0, seconds - elapsed);
  useEffect(() => {
    if (startedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [startedAt]);
  useEffect(() => {
    if (startedAt !== null && remaining === 0 && !done.current) {
      done.current = true;
      playBeep();
      setStartedAt(null);
      onStop(seconds, true);
    }
  }, [remaining, startedAt, seconds, onStop]);

  if (startedAt === null) {
    return (
      <button
        type="button"
        disabled={disabled || seconds <= 0}
        onClick={() => {
          done.current = false;
          setNow(Date.now());
          setStartedAt(Date.now());
        }}
        data-testid="set-timer-start"
        className={cn(
          'flex w-full items-center justify-center gap-2 rounded-xl border border-accent/60 bg-accent/10 px-4 font-semibold text-accent active:bg-accent/20 disabled:opacity-40',
          comfort ? 'min-h-touch-lg text-lg' : 'min-h-touch text-base',
        )}
      >
        <span aria-hidden="true">▶</span>
        {t('set.timerStart', { time: formatHold(seconds) })}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 rounded-xl bg-accent/10 p-1.5" data-testid="set-timer">
      <span
        role="timer"
        aria-live="off"
        aria-label={t('set.timerRemaining', { time: formatHold(remaining) })}
        className={cn('flex-1 text-center font-bold tabular-nums text-accent', comfort ? 'text-4xl' : 'text-3xl')}
        data-testid="set-timer-remaining"
      >
        {remaining}
      </span>
      <button
        type="button"
        onClick={() => {
          done.current = true;
          setStartedAt(null);
          onStop(elapsed, false);
        }}
        data-testid="set-timer-stop"
        className="min-h-touch rounded-xl border border-border bg-surface2 px-4 font-semibold active:bg-border"
      >
        {t('set.timerStop')}
      </button>
    </div>
  );
}

/** Ligne de série : numéro (tap = échauffement), précédent, cible, charge / répétitions (ou durée) avec −/+, validation. */
export function SetRow({ set, label, previous, targetReps, measure, loadable, src, comfort, onChange, onToggleDone, onToggleWarmup, onRemove }: SetRowProps) {
  const { t } = useTranslation(['training', 'common']);
  const up = stepUp(set.weight_kg, src);
  const down = stepDown(set.weight_kg, src);
  const labels = useWeightStepLabels(set.weight_kg, up, down);
  const timed = measure === 'time' || isTimedSet(set);
  const noLoad = timed || loadable === false;
  const hasTarget = set.target_reps != null || set.target_weight_kg != null || set.target_duration_s != null;
  const targetValue = timed
    ? { reps: null, weight_kg: null, duration_s: set.target_duration_s ?? null }
    : { reps: set.target_reps ?? null, weight_kg: set.target_weight_kg ?? null };
  // Minuteur : la plus longue des durées saisie / visée (« + » allonge, un arrêt anticipé ne raccourcit pas la cible).
  const holdTarget = Math.max(set.duration_s ?? 0, set.target_duration_s ?? 0) || previous?.duration_s || 30;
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
              {t('set.target', { value: formatSetValue(targetValue) })}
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
      <div className={cn('mt-1.5 grid gap-1.5', comfort || noLoad ? 'grid-cols-1' : 'grid-cols-2')}>
        {timed ? (
          <div className="flex min-w-0 flex-col gap-1">
            <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">{t('set.durationLabel')}</span>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                className={step}
                aria-label={t('set.durationDown', { step: TIME_STEP_S })}
                data-testid="set-duration-down"
                onClick={() => onChange({ duration_s: stepDuration(set.duration_s ?? set.target_duration_s ?? null, -TIME_STEP_S) })}
              >
                −
              </button>
              <NumInput
                value={set.duration_s ?? null}
                onChange={(v) => onChange({ duration_s: v })}
                decimals={0}
                max={3600}
                ariaLabel={t('set.durationAria')}
                placeholder={set.target_duration_s != null ? String(set.target_duration_s) : '0'}
                data-testid="set-duration"
                className={comfort ? 'h-14' : undefined}
                textClass={comfort ? 'text-2xl' : undefined}
              />
              <button
                type="button"
                className={step}
                aria-label={t('set.durationUp', { step: TIME_STEP_S })}
                data-testid="set-duration-up"
                onClick={() => onChange({ duration_s: stepDuration(set.duration_s ?? set.target_duration_s ?? null, TIME_STEP_S) })}
              >
                +
              </button>
            </div>
            <HoldTimer
              key={set.id}
              seconds={holdTarget}
              comfort={comfort}
              disabled={set.done}
              onStop={(held, finished) => {
                onChange({ duration_s: held });
                if (finished && !set.done) onToggleDone();
              }}
            />
          </div>
        ) : null}
        {!noLoad && (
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
        )}
        {!timed && (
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
        )}
      </div>
    </li>
  );
}
