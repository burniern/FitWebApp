import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkoutSet } from '@shared/types';
import { TIME_STEP_S, type LoadSource } from '@shared/coach';
import { groupPosition } from '@shared/groups';
import { Button } from '../../../components';
import { cn } from '../../../lib/cn';
import { badgeFor, stepDown, stepUp } from '../../../lib/coach';
import { formatDuration } from '../../../lib/format';
import { allDone, currentSet, nextPendingAfter, nextSetId, prevSetId, setPosition } from '../../../lib/gymMode';
import { useRestTimerState } from '../../../lib/restTimer';
import { formatLastPerformance, formatSetValue, isTimedSet, parseTargetReps, pickLastSet, stepReps } from '../../../lib/workoutLogic';
import { weightUnit } from '../../../lib/weight';
import type { ActiveSession, SyncStatus } from '../../../lib/workoutStore';
import { BADGE_TONES } from './CoachPanel';
import { NumInput } from './NumInput';
import { BigRestTimer } from './RestTimerBar';
import { CheckIcon, HoldTimer, useWeightStepLabels } from './SetRow';
import { SyncStatusBadge } from './SyncStatusBadge';
import { WeightInput } from './WeightInput';

interface GymModeViewProps {
  session: ActiveSession;
  elapsed: number;
  status: SyncStatus;
  lastError: string | null;
  /** Charges disponibles pour l'exercice d'un bloc (équipement retenu, sinon pas standard). */
  srcFor: (order: number) => LoadSource;
  onChangeSet: (setId: string, patch: Partial<WorkoutSet>) => void;
  onToggleDone: (setId: string) => void;
  onExit: () => void;
  onFinish: () => void;
}

const HUGE_BTN =
  'flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl border-2 border-border bg-surface2 text-5xl font-bold text-text select-none active:bg-border disabled:opacity-40 sm:h-24 sm:w-24';

/** Très gros réglage −/valeur/+ (charge ou répétitions). */
function BigStepper({ label, minus, plus, children }: { label: string; minus: ReactNode; plus: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-center text-lg font-semibold uppercase tracking-wide text-muted">{label}</span>
      <div className="flex items-center gap-2 sm:gap-3">
        {minus}
        <div className="min-w-0 flex-1">{children}</div>
        {plus}
      </div>
    </div>
  );
}

/**
 * Mode salle : une série à la fois, chiffres très gros (charge, répétitions, minuteur), boutons « Série faite »,
 * −/+ et « Suivant » énormes ; paysage : saisie à gauche, minuteur et actions à droite. L'écran reste allumé
 * (wake lock de la séance en cours).
 */
export function GymModeView({ session, elapsed, status, lastError, srcFor, onChangeSet, onToggleDone, onExit, onFinish }: GymModeViewProps) {
  const { t } = useTranslation(['training', 'common']);
  const [cursor, setCursor] = useState<string | null>(null);
  const timer = useRestTimerState();
  const sets = session.workout.sets;
  const set = currentSet(sets, cursor);
  const pos = set ? setPosition(sets, set.id) : null;
  const finished = allDone(sets);
  const info = set ? session.exercises[set.exercise_id] : undefined;
  const name = info?.name ?? t('exercise');
  const src = set ? srcFor(set.exercise_order) : null;
  const up = set && src ? stepUp(set.weight_kg, src) : null;
  const down = set && src ? stepDown(set.weight_kg, src) : null;
  const labels = useWeightStepLabels(set?.weight_kg ?? null, up, down);
  const suggestion = set ? session.coach?.[set.exercise_id] : undefined;
  const badge = suggestion ? badgeFor(suggestion) : null;
  const working = set && !set.is_warmup ? (pos?.set ?? 1) - 1 : -1;
  const previous = set && !set.is_warmup ? pickLastSet(session.last[set.exercise_id], working) : null;
  const targetReps = set ? (set.target_reps ?? parseTargetReps(session.plan[set.exercise_id]?.reps)) : null;
  // Phase 18 : exercice au temps (durée) ou sans charge (exercice doux).
  const timed = set ? info?.measure === 'time' || isTimedSet(set) : false;
  const noLoad = timed || info?.loadable === false;
  const hasTarget = set && (set.target_reps != null || set.target_weight_kg != null || set.target_duration_s != null);
  const lastLabel = set ? formatLastPerformance(session.last[set.exercise_id]) : null;
  const next = set ? nextSetId(sets, set.id) : null;
  const prev = set ? prevSetId(sets, set.id) : null;
  // Phase 20 : superset / circuit — position (A2, tour 2/3) et exercice à enchaîner sans repos.
  const group = set ? groupPosition(sets, session.workout.groups, set.id) : null;
  const upcoming = set && group && !set.done ? nextPendingAfter(sets, set.id) : null;
  const chainTo =
    upcoming && group && upcoming.group_key === group.key && upcoming.exercise_order !== set?.exercise_order
      ? (session.exercises[upcoming.exercise_id]?.name ?? t('exercise'))
      : null;

  const validate = () => {
    if (!set) return;
    const wasDone = set.done;
    onToggleDone(set.id);
    // Validée : on passe automatiquement à la première série restante ; dévalidée : on reste dessus.
    setCursor(wasDone ? set.id : null);
  };

  return (
    <div
      data-testid="gym-mode"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-bg text-text"
      style={{
        paddingTop: 'calc(var(--safe-top) + 8px)',
        paddingBottom: 'calc(var(--safe-bottom) + 12px)',
        paddingLeft: 'max(12px, var(--safe-left))',
        paddingRight: 'max(12px, var(--safe-right))',
      }}
    >
      <header className="flex items-center gap-3 pb-3">
        <Button variant="secondary" onClick={onExit} data-testid="gym-mode-exit" className="shrink-0">
          {t('gym.exit')}
        </Button>
        <div className="flex min-w-0 flex-1 flex-col items-center">
          <span className="text-3xl font-bold leading-none tabular-nums sm:text-4xl" data-testid="session-elapsed" aria-label={t('session.elapsed')}>
            {formatDuration(elapsed)}
          </span>
          <SyncStatusBadge status={status} title={lastError ?? undefined} />
        </div>
        <Button onClick={onFinish} data-testid="session-finish" className="shrink-0">
          {t('session.finish')}
        </Button>
      </header>

      {!set ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
          <p className="text-2xl font-semibold">{t('gym.empty')}</p>
          <Button size="lg" onClick={onExit}>
            {t('gym.exit')}
          </Button>
        </div>
      ) : (
        <div className="grid flex-1 gap-4 landscape:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] landscape:items-start">
          <section className="flex min-w-0 flex-col gap-4 rounded-3xl bg-surface p-4" aria-labelledby="gym-exercise-name">
            <div className="flex flex-col gap-1">
              <p className="text-lg font-medium text-muted tabular-nums" data-testid="gym-set-position">
                {pos && t('gym.exerciseOf', { n: pos.exercise, count: pos.exercises })}
                {' · '}
                {pos?.set != null ? t('gym.setOf', { n: pos.set, count: pos.sets }) : t('set.warmup')}
              </p>
              {group && (
                <p className="flex flex-wrap items-center gap-2 text-lg font-semibold tabular-nums text-accent" data-testid="gym-group">
                  <span className="rounded-xl bg-accent/15 px-3 py-1">{t('group.badge', { label: group.label, kind: t(`group.kinds.${group.kind}`) })}</span>
                  {group.round !== null && <span>{t('group.round', { n: group.round, count: group.rounds })}</span>}
                </p>
              )}
              <h1 id="gym-exercise-name" className="break-words text-3xl font-bold leading-tight sm:text-4xl" data-testid="gym-exercise-name">
                {name}
              </h1>
              {hasTarget && set && (
                <p className="break-words text-2xl font-semibold tabular-nums text-accent" data-testid="gym-target">
                  {t('set.target', {
                    value: formatSetValue(
                      timed ? { reps: null, weight_kg: null, duration_s: set.target_duration_s ?? null } : { reps: set.target_reps ?? null, weight_kg: set.target_weight_kg ?? null },
                    ),
                  })}
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                {badge && <span className={cn('rounded-xl border px-3 py-1 text-lg font-semibold tabular-nums', BADGE_TONES[badge.tone])}>{badge.label}</span>}
                {set.done && (
                  <span className="rounded-xl bg-accent/15 px-3 py-1 text-lg font-semibold text-accent" data-testid="gym-set-is-done">
                    {t('gym.alreadyDone')}
                  </span>
                )}
              </div>
              {previous && (
                <p className="text-lg text-muted tabular-nums" data-testid="gym-previous">
                  {t('gym.previous', { value: formatSetValue(previous) })}
                </p>

              )}
              {!previous && lastLabel === null && <p className="text-lg text-muted">{t('session.firstTime')}</p>}
              {chainTo && (
                <p className="break-words text-xl font-semibold text-text" data-testid="gym-group-next">
                  {t('group.gymNext', { name: chainTo })}
                </p>
              )}
            </div>

            <div className={cn('grid gap-4', !noLoad && 'sm:grid-cols-2 landscape:grid-cols-1 xl:landscape:grid-cols-2')}>
              {timed && (
                <div className="flex flex-col gap-3">
                  <BigStepper
                    label={t('set.durationLabel')}
                    minus={
                      <button
                        type="button"
                        className={HUGE_BTN}
                        aria-label={t('set.durationDown', { step: TIME_STEP_S })}
                        data-testid="gym-duration-down"
                        onClick={() => onChangeSet(set.id, { duration_s: Math.max(0, (set.duration_s ?? set.target_duration_s ?? 0) - TIME_STEP_S) })}
                      >
                        −
                      </button>
                    }
                    plus={
                      <button
                        type="button"
                        className={HUGE_BTN}
                        aria-label={t('set.durationUp', { step: TIME_STEP_S })}
                        data-testid="gym-duration-up"
                        onClick={() => onChangeSet(set.id, { duration_s: Math.min(3600, (set.duration_s ?? set.target_duration_s ?? 0) + TIME_STEP_S) })}
                      >
                        +
                      </button>
                    }
                  >
                    <NumInput
                      key={`d-${set.id}`}
                      value={set.duration_s ?? null}
                      onChange={(v) => onChangeSet(set.id, { duration_s: v })}
                      decimals={0}
                      max={3600}
                      ariaLabel={t('set.durationAria')}
                      placeholder={set.target_duration_s != null ? String(set.target_duration_s) : '0'}
                      data-testid="gym-duration"
                      className="h-24 rounded-2xl sm:h-28"
                      textClass="text-6xl sm:text-7xl"
                    />
                  </BigStepper>
                  <HoldTimer
                    key={`t-${set.id}`}
                    seconds={Math.max(set.duration_s ?? 0, set.target_duration_s ?? 0) || previous?.duration_s || 30}
                    comfort
                    disabled={set.done}
                    onStop={(held, finishedHold) => {
                      onChangeSet(set.id, { duration_s: held });
                      if (finishedHold && !set.done) validate();
                    }}
                  />
                </div>
              )}
              {!noLoad && (
              <BigStepper
                label={t('set.weightLabel', { unit: weightUnit() })}
                minus={
                  <button
                    type="button"
                    className={HUGE_BTN}
                    aria-label={labels.down}
                    disabled={down === null}
                    data-testid="gym-weight-down"
                    onClick={() => down !== null && onChangeSet(set.id, { weight_kg: down })}
                  >
                    −
                  </button>
                }
                plus={
                  <button
                    type="button"
                    className={HUGE_BTN}
                    aria-label={labels.up}
                    disabled={up === null}
                    data-testid="gym-weight-up"
                    onClick={() => up !== null && onChangeSet(set.id, { weight_kg: up })}
                  >
                    +
                  </button>
                }
              >
                <WeightInput
                  key={`w-${set.id}`}
                  valueKg={set.weight_kg}
                  onChangeKg={(v) => onChangeSet(set.id, { weight_kg: v })}
                  ariaLabel={t('set.weightAria', { unit: weightUnit() })}
                  placeholder="0"
                  data-testid="gym-weight"
                  className="h-24 rounded-2xl sm:h-28"
                  textClass="text-6xl sm:text-7xl"
                />
              </BigStepper>
              )}
              {!timed && (
              <BigStepper
                label={t('set.repsLabel')}
                minus={
                  <button type="button" className={HUGE_BTN} aria-label={t('set.repsDown')} data-testid="gym-reps-down" onClick={() => onChangeSet(set.id, { reps: stepReps(set.reps, -1) })}>
                    −
                  </button>
                }
                plus={
                  <button type="button" className={HUGE_BTN} aria-label={t('set.repsUp')} data-testid="gym-reps-up" onClick={() => onChangeSet(set.id, { reps: stepReps(set.reps, 1) })}>
                    +
                  </button>
                }
              >
                <NumInput
                  key={`r-${set.id}`}
                  value={set.reps}
                  onChange={(v) => onChangeSet(set.id, { reps: v })}
                  decimals={0}
                  max={1000}
                  ariaLabel={t('set.repsAria')}
                  placeholder={targetReps !== null ? String(targetReps) : '0'}
                  data-testid="gym-reps"
                  className="h-24 rounded-2xl sm:h-28"
                  textClass="text-6xl sm:text-7xl"
                />
              </BigStepper>
              )}
            </div>
          </section>

          <section className="flex min-w-0 flex-col gap-4" aria-label={t('gym.actions')}>
            {timer && <BigRestTimer />}
            {finished && (
              <p className="rounded-3xl bg-accent/10 p-4 text-center text-2xl font-semibold text-accent" data-testid="gym-all-done">
                {t('gym.allDone')}
              </p>
            )}
            <button
              type="button"
              onClick={validate}
              data-testid="gym-set-done"
              aria-pressed={set.done}
              className={cn(
                'flex min-h-[112px] w-full items-center justify-center gap-3 rounded-3xl px-4 text-3xl font-bold sm:text-4xl',
                set.done ? 'border-2 border-border bg-surface2 text-text active:bg-border' : 'bg-accent-fill text-on-accent active:bg-accent-fill/80',
              )}
            >
              <CheckIcon size={44} />
              {set.done ? t('gym.undo') : t('gym.done')}
            </button>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={prev === null}
                onClick={() => prev && setCursor(prev)}
                data-testid="gym-prev"
                className="flex min-h-[88px] items-center justify-center rounded-3xl border-2 border-border bg-surface2 text-2xl font-bold active:bg-border disabled:opacity-40"
              >
                {t('gym.prev')}
              </button>
              <button
                type="button"
                disabled={next === null}
                onClick={() => next && setCursor(next)}
                data-testid="gym-next"
                className="flex min-h-[88px] items-center justify-center rounded-3xl border-2 border-border bg-surface2 text-2xl font-bold active:bg-border disabled:opacity-40"
              >
                {t('gym.next')}
              </button>
            </div>
            {finished && (
              <button
                type="button"
                onClick={onFinish}
                data-testid="gym-finish"
                className="flex min-h-[88px] w-full items-center justify-center rounded-3xl bg-accent-fill px-4 text-2xl font-bold text-on-accent active:bg-accent-fill/80"
              >
                {t('session.finish')}
              </button>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
