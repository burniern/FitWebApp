import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { CoachSuggestion, ExerciseSummary, GymEquipment, WorkoutSet } from '@shared/types';
import { fetchSuggestions, useGymLocations } from '../../../api/coach';
import { fetchLast, summaryPath, toExerciseInfo, useStartWorkout } from '../../../api/workouts';
import { applySuggestion, defaultLocation, loadSourceFor, localSuggestion } from '../../../lib/coach';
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
  newId,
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
  const locations = useGymLocations();
  const [locationOpen, setLocationOpen] = useState(false);
  const location =
    workout.location_id != null ? locations.data?.find((l) => l.id === workout.location_id) : defaultLocation(locations.data);
  // Matériel du lieu : réseau / cache React Query, sinon copie enregistrée avec la séance (hors ligne).
  const gear: GymEquipment[] = location?.equipment ?? session.gear ?? [];

  /** Suggestion pour un exercice : serveur, sinon calcul local (dernier historique connu + matériel en cache). */
  const suggestFor = async (
    exerciseId: string,
    opts: { equipmentId?: number | null; noEquipment?: boolean; workSets?: number; locationId?: number | null; equipment?: GymEquipment[] },
  ): Promise<CoachSuggestion | null> => {
    const s = workoutStore.getSnapshot().active ?? session;
    const info = s.exercises[exerciseId];
    const base = {
      id: exerciseId,
      catalog_equipment: info?.equipment ?? null,
      last: s.last[exerciseId] ?? null,
      reps_text: s.plan[exerciseId]?.reps ?? null,
      work_sets: opts.workSets ?? null,
    };
    if (opts.noEquipment) {
      return localSuggestion({ exercise_id: exerciseId, catalog_equipment: base.catalog_equipment, equipment: [], last: base.last, reps_text: base.reps_text, work_sets: base.work_sets });
    }
    const r = await fetchSuggestions({
      exercises: [{ ...base, equipment_id: opts.equipmentId ?? null }],
      location_id: opts.locationId ?? s.workout.location_id ?? null,
      equipment: opts.equipment ?? gear,
    });
    return r.suggestions[0] ?? null;
  };

  const onChangeEquipment = async (order: number, exerciseId: string, equipmentId: number | null) => {
    setSets((sets) => sets.map((x) => (x.exercise_order === order && !x.done ? { ...x, equipment_id: equipmentId } : x)));
    const working = workout.sets.filter((x) => x.exercise_order === order && !x.is_warmup).length;
    const sg = await suggestFor(exerciseId, { equipmentId, noEquipment: equipmentId === null, workSets: working || undefined });
    if (!sg) return;
    workoutStore.update((s) => ({
      ...s,
      coach: { ...(s.coach ?? {}), [exerciseId]: sg },
      workout: { ...s.workout, sets: applySuggestion(s.workout.sets, order, { ...sg, equipment_id: equipmentId }) },
    }));
  };

  const onChangeLocation = async (locationId: number) => {
    setLocationOpen(false);
    const loc = locations.data?.find((l) => l.id === locationId);
    workoutStore.update((s) => ({
      ...s,
      gear: loc?.equipment ?? s.gear,
      workout: {
        ...s.workout,
        location_id: locationId,
        sets: s.workout.sets.map((x) => (x.done ? x : { ...x, equipment_id: null })),
      },
    }));
    const current = groupByExercise(workoutStore.getSnapshot().active?.workout.sets ?? []);
    for (const b of current) {
      if (b.sets.every((x) => x.done)) continue;
      const sg = await suggestFor(b.exercise_id, {
        locationId,
        equipment: loc?.equipment ?? [],
        workSets: b.sets.filter((x) => !x.is_warmup).length || undefined,
      });
      if (!sg) continue;
      workoutStore.update((s) => ({
        ...s,
        coach: { ...(s.coach ?? {}), [b.exercise_id]: sg },
        workout: { ...s.workout, sets: applySuggestion(s.workout.sets, b.order, sg) },
      }));
    }
  };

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
    const r = await fetchSuggestions({
      exercises: [{ id: ex.id, catalog_equipment: ex.equipment, last: last ?? null, reps_text: session.plan[ex.id]?.reps ?? null }],
      location_id: workout.location_id ?? location?.id ?? null,
      equipment: gear,
    });
    const sg = r.suggestions[0];
    workoutStore.update((s) => {
      let sets = addExercise(s.workout.sets, ex.id, last, s.plan[ex.id]?.rest_s ?? DEFAULT_REST_S);
      const order = sets.reduce((m, x) => Math.max(m, x.exercise_order), 0);
      if (sg) sets = applySuggestion(sets, order, sg, { resize: true, makeId: newId });
      return {
        ...s,
        exercises: { ...s.exercises, [ex.id]: toExerciseInfo(ex) },
        last: { ...s.last, [ex.id]: last ?? null },
        ...(sg ? { coach: { ...(s.coach ?? {}), [ex.id]: sg } } : {}),
        workout: { ...s.workout, sets },
      };
    });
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
        {(locations.data?.length ?? 0) > 1 || location ? (
          <button
            type="button"
            onClick={() => setLocationOpen(true)}
            disabled={(locations.data?.length ?? 0) < 2}
            data-testid="session-location"
            className="flex min-h-[48px] items-center justify-between rounded-xl border border-border bg-surface px-4 text-left disabled:opacity-100"
            aria-label={`Lieu de la séance : ${location?.name ?? '—'}${(locations.data?.length ?? 0) > 1 ? ' (toucher pour changer)' : ''}`}
          >
            <span className="text-sm text-muted">Lieu</span>
            <span className="font-semibold">{location?.name ?? '—'}</span>
          </button>
        ) : null}
        {blocks.map((b, i) => {
          // Équipement courant : celui des séries restantes (sinon de la dernière série faite).
          const ref = b.sets.find((x) => !x.done && !x.is_warmup) ?? b.sets.find((x) => !x.done) ?? b.sets[b.sets.length - 1];
          const equipmentId = ref?.equipment_id ?? null;
          const eq = equipmentId !== null ? (gear.find((g) => g.id === equipmentId) ?? null) : null;
          return (
          <ExerciseCard
            key={`${b.order}-${b.exercise_id}`}
            block={b}
            info={session.exercises[b.exercise_id]}
            last={session.last[b.exercise_id]}
            plan={session.plan[b.exercise_id]}
            suggestion={session.coach?.[b.exercise_id]}
            equipment={gear}
            equipmentId={eq ? eq.id : null}
            src={loadSourceFor(eq, session.exercises[b.exercise_id]?.equipment)}
            onChangeEquipment={(id) => void onChangeEquipment(b.order, b.exercise_id, id)}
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
          );
        })}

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

      <BottomSheet open={locationOpen} onClose={() => setLocationOpen(false)} title="Lieu de la séance">
        <ul className="flex flex-col gap-2 pb-2" role="radiogroup" aria-label="Lieu de la séance">
          {(locations.data ?? []).map((l) => (
            <li key={l.id}>
              <button
                type="button"
                role="radio"
                aria-checked={l.id === location?.id}
                data-testid="session-location-option"
                onClick={() => void onChangeLocation(l.id)}
                className={cn(
                  'flex min-h-[56px] w-full items-center justify-between rounded-xl border px-4 text-left',
                  l.id === location?.id ? 'border-accent bg-accent/10' : 'border-border bg-surface2',
                )}
              >
                <span className="font-semibold">{l.name}</span>
                <span className="text-sm text-muted">
                  {l.equipment.length} équipement{l.equipment.length > 1 ? 's' : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </BottomSheet>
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
