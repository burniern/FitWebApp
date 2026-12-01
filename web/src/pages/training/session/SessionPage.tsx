import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { ExerciseSummary, WorkoutSet } from '@shared/types';
import { fetchLast, summaryPath, toExerciseInfo, useStartWorkout } from '../../../api/workouts';
import { BottomSheet, Button, ConfirmSheet, EmptyState, PageSpinner, useToast } from '../../../components';
import { ExercisePicker } from '../../../components/training';
import { IconBack, IconPlus, IconTraining } from '../../../components/icons';
import { cn } from '../../../lib/cn';
import { formatDuration, formatShortDate } from '../../../lib/format';
import { restTimer, useRestTimerState } from '../../../lib/restTimer';
import {
  addExercise,
  addSet,
  DEFAULT_REST_S,
  groupByExercise,
  moveExercise,
  removeExercise,
  removeSet,
  toggleSetDone,
  updateSet,
  workoutStats,
} from '../../../lib/workoutLogic';
import { useWorkoutStore, workoutStore, type ActiveSession } from '../../../lib/workoutStore';
import { ExerciseCard } from './ExerciseCard';
import { ExerciseInfoSheet } from './ExerciseInfoSheet';
import { useElapsed, useWakeLock } from './hooks';
import { RestTimerBar } from './RestTimerBar';
import { SyncStatusBadge } from './SyncStatusBadge';

const setSets = (fn: (sets: WorkoutSet[]) => WorkoutSet[]) =>
  workoutStore.update((s) => ({ ...s, workout: { ...s.workout, sets: fn(s.workout.sets) } }));

function NoActiveSession() {
  const navigate = useNavigate();
  const { start, starting } = useStartWorkout();
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-lg flex-col justify-center px-4">
      <EmptyState
        icon={<IconTraining />}
        title="Aucune séance en cours"
        description="Démarrez une séance vide ou choisissez un modèle depuis l’onglet Entraînement."
        action={
          <div className="flex flex-col gap-2">
            <Button
              block
              size="lg"
              loading={starting}
              data-testid="start-empty-workout"
              onClick={() => void start({ name: `Séance du ${formatShortDate(new Date())}` })}
            >
              Démarrer une séance vide
            </Button>
            <Button variant="secondary" block onClick={() => navigate('/entrainement')}>
              Retour à l’entraînement
            </Button>
          </div>
        }
      />
    </main>
  );
}

/** Écran plein écran de la séance en cours (hors barre de navigation). */
export function SessionPage() {
  const { loaded, active, status, lastError } = useWorkoutStore();
  if (!active) return loaded ? <NoActiveSession /> : <PageSpinner />;
  return <ActiveSessionView session={active} status={status} lastError={lastError} />;
}

function ActiveSessionView({
  session,
  status,
  lastError,
}: {
  session: ActiveSession;
  status: ReturnType<typeof useWorkoutStore>['status'];
  lastError: string | null;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const { workout } = session;
  const elapsed = useElapsed(workout.started_at);
  const timer = useRestTimerState();
  useWakeLock(true);

  const [picker, setPicker] = useState(false);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [removeOrder, setRemoveOrder] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);

  const blocks = useMemo(() => groupByExercise(workout.sets), [workout.sets]);
  const stats = useMemo(() => workoutStats(workout.sets), [workout.sets]);

  const onToggleDone = (setId: string) => {
    let rest: number | null = null;
    let exerciseId = '';
    workoutStore.update((s) => {
      const res = toggleSetDone(s.workout.sets, setId, new Date().toISOString(), s.plan);
      rest = res.restSeconds;
      exerciseId = s.workout.sets.find((x) => x.id === setId)?.exercise_id ?? '';
      return { ...s, workout: { ...s.workout, sets: res.sets } };
    });
    if (rest !== null) restTimer.start(rest, session.exercises[exerciseId]?.name);
  };

  const onPick = async (ex: ExerciseSummary) => {
    const known = ex.id in session.last;
    const last = known ? session.last[ex.id] : await fetchLast(ex.id);
    workoutStore.update((s) => ({
      ...s,
      exercises: { ...s.exercises, [ex.id]: toExerciseInfo(ex) },
      last: { ...s.last, [ex.id]: last ?? null },
      workout: { ...s.workout, sets: addExercise(s.workout.sets, ex.id, last, s.plan[ex.id]?.rest_s ?? DEFAULT_REST_S) },
    }));
  };

  const onFinish = async (dropUndone: boolean) => {
    setFinishing(true);
    try {
      restTimer.skip();
      const summary = await workoutStore.finish({ dropUndone });
      void qc.invalidateQueries();
      if (summary.pending) toast.show('Séance enregistrée sur l’appareil : elle sera envoyée au retour du réseau.');
      navigate(summaryPath(summary.workout.id), { replace: true });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : 'Impossible de terminer la séance.', { variant: 'error' });
      setFinishing(false);
    }
  };

  const onDiscard = async () => {
    restTimer.skip();
    await workoutStore.discard();
    void qc.invalidateQueries();
    toast.show('Séance abandonnée.');
    navigate('/entrainement', { replace: true });
  };

  return (
    <div className={cn('mx-auto min-h-[100dvh] max-w-lg', timer ? 'pb-40' : 'pb-safe')}>
      <header className="sticky top-safe z-30 border-b border-border/60 bg-bg/95 px-3 pb-2 pt-1 backdrop-blur">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => navigate('/entrainement')}
            aria-label="Retour à l’entraînement (la séance continue)"
            className="-ml-2 flex h-12 w-12 items-center justify-center rounded-full active:bg-surface2"
          >
            <IconBack />
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-3xl font-bold leading-none tabular-nums" data-testid="session-elapsed" aria-label="Durée écoulée">
              {formatDuration(elapsed)}
            </span>
            <SyncStatusBadge status={status} title={lastError ?? undefined} />
          </div>
          <Button size="md" onClick={() => setFinishOpen(true)} data-testid="session-finish">
            Terminer
          </Button>
        </div>
        <input
          type="text"
          value={workout.name}
          maxLength={100}
          onChange={(e) => {
            const name = e.target.value;
            workoutStore.update((s) => ({ ...s, workout: { ...s.workout, name } }));
          }}
          aria-label="Nom de la séance"
          data-testid="session-name"
          className="mt-1 h-12 w-full text-ellipsis rounded-lg bg-transparent px-1 text-xl font-semibold text-text focus:bg-surface2 focus:outline-none"
        />
      </header>

      <main className="flex flex-col gap-3 px-3 pt-3">
        {blocks.length === 0 && (
          <EmptyState title="Séance vide" description="Ajoutez un premier exercice pour commencer." className="py-8" />
        )}
        {blocks.map((b, i) => (
          <ExerciseCard
            key={`${b.order}-${b.exercise_id}`}
            block={b}
            info={session.exercises[b.exercise_id]}
            last={session.last[b.exercise_id]}
            plan={session.plan[b.exercise_id]}
            isFirst={i === 0}
            isLast={i === blocks.length - 1}
            onShowInfo={() => setInfoId(b.exercise_id)}
            onChangeSet={(id, patch) => setSets((sets) => updateSet(sets, id, patch))}
            onToggleDone={onToggleDone}
            onToggleWarmup={(id) => setSets((sets) => sets.map((x) => (x.id === id ? { ...x, is_warmup: !x.is_warmup } : x)))}
            onRemoveSet={(id) => setSets((sets) => removeSet(sets, id))}
            onAddSet={() => setSets((sets) => addSet(sets, b.order))}
            onMove={(dir) => setSets((sets) => moveExercise(sets, b.order, dir))}
            onRemove={() => setRemoveOrder(b.order)}
          />
        ))}

        <Button variant="secondary" size="lg" block icon={<IconPlus />} onClick={() => setPicker(true)} data-testid="session-add-exercise">
          Ajouter un exercice
        </Button>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium text-muted">Notes de séance</span>
          <textarea
            value={workout.notes ?? ''}
            maxLength={2000}
            rows={3}
            placeholder="Sensations, réglages machine…"
            onChange={(e) => {
              const notes = e.target.value;
              workoutStore.update((s) => ({ ...s, workout: { ...s.workout, notes } }));
            }}
            data-testid="session-notes"
            className="rounded-xl border border-border bg-surface2 p-3 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
          />
        </label>

        <Button variant="ghost" block className="mb-4 text-danger" onClick={() => setDiscardOpen(true)} data-testid="session-discard">
          Abandonner la séance
        </Button>
      </main>

      <RestTimerBar />

      <ExercisePicker open={picker} onClose={() => setPicker(false)} onSelect={(ex) => void onPick(ex)} />
      <ExerciseInfoSheet exerciseId={infoId} local={infoId ? session.exercises[infoId] : undefined} onClose={() => setInfoId(null)} />
      <FinishSheet
        open={finishOpen}
        onClose={() => setFinishOpen(false)}
        pending={stats.pending_sets}
        doneSets={stats.done_sets}
        loading={finishing}
        onConfirm={(drop) => void onFinish(drop)}
      />
      <ConfirmSheet
        open={discardOpen}
        title="Abandonner la séance ?"
        message="La séance et toutes ses séries seront supprimées définitivement."
        confirmLabel="Abandonner"
        onClose={() => setDiscardOpen(false)}
        onConfirm={() => void onDiscard()}
      />
      <ConfirmSheet
        open={removeOrder !== null}
        title="Retirer l’exercice ?"
        message="Ses séries seront supprimées de la séance."
        confirmLabel="Retirer"
        onClose={() => setRemoveOrder(null)}
        onConfirm={() => {
          if (removeOrder !== null) setSets((sets) => removeExercise(sets, removeOrder));
          setRemoveOrder(null);
        }}
      />
    </div>
  );
}

function FinishSheet({
  open,
  onClose,
  pending,
  doneSets,
  loading,
  onConfirm,
}: {
  open: boolean;
  onClose: () => void;
  pending: number;
  doneSets: number;
  loading: boolean;
  onConfirm: (dropUndone: boolean) => void;
}) {
  const [keep, setKeep] = useState(false);
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Terminer la séance ?"
      footer={
        <div className="flex gap-3 pb-3">
          <Button variant="secondary" block onClick={onClose}>
            Continuer
          </Button>
          <Button block loading={loading} onClick={() => onConfirm(!keep)} data-testid="finish-confirm">
            Terminer
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {doneSets === 0 && <p className="text-carbs">Aucune série de travail validée.</p>}
        {pending > 0 ? (
          <>
            <p className="text-muted">
              {pending} série{pending > 1 ? 's' : ''} non validée{pending > 1 ? 's' : ''}.
            </p>
            <div role="radiogroup" aria-label="Séries non validées" className="flex flex-col gap-2">
              {[
                { value: false, label: 'Les supprimer', hint: 'Seules les séries validées sont enregistrées.' },
                { value: true, label: 'Les conserver', hint: 'Elles restent visibles mais ne comptent pas dans le volume.' },
              ].map((o) => (
                <button
                  key={String(o.value)}
                  type="button"
                  role="radio"
                  aria-checked={keep === o.value}
                  data-testid={o.value ? 'finish-keep-undone' : 'finish-drop-undone'}
                  onClick={() => setKeep(o.value)}
                  className={cn(
                    'flex min-h-[56px] flex-col items-start justify-center rounded-xl border px-4 py-2 text-left',
                    keep === o.value ? 'border-accent bg-accent/10' : 'border-border bg-surface2',
                  )}
                >
                  <span className="font-semibold">{o.label}</span>
                  <span className="text-sm text-muted">{o.hint}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <p className="text-muted">Toutes les séries sont validées. Bravo !</p>
        )}
      </div>
    </BottomSheet>
  );
}
