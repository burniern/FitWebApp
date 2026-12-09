import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import {
  COACH_EQUIPMENT_NONE,
  type CoachSuggestion,
  type ExerciseGroup,
  type ExerciseSummary,
  type GymEquipment,
  type WorkoutSet,
} from '@shared/types';
import { groupPosition } from '@shared/groups';
import { fetchSuggestions, useGymLocations } from '../../../api/coach';
import { fetchLast, summaryPath, toExerciseInfo, useStartWorkout } from '../../../api/workouts';
import { applySuggestion, defaultLocation, loadSourceFor } from '../../../lib/coach';
import { BottomSheet, Button, ConfirmSheet, EmptyState, PageSpinner, useToast } from '../../../components';
import { ExercisePicker, GroupSettingsSheet } from '../../../components/training';
import { getUnitPreferences } from '../../../lib/units';
import { IconBack, IconPlus, IconTraining } from '../../../components/icons';
import { cn } from '../../../lib/cn';
import { formatDuration, formatShortDate } from '../../../lib/format';
import { useGymMode } from '../../../lib/gymMode';
import { useComfort } from '../../../lib/preferences';
import { restTimer, useRestTimerState } from '../../../lib/restTimer';
import {
  addExercise,
  addSet,
  DEFAULT_REST_S,
  groupByExercise,
  insertWarmup,
  isBarbellExercise,
  linkWithNext,
  moveExercise,
  newId,
  removeExercise,
  removeSet,
  toggleSetDone,
  unlinkExercise,
  updateSet,
  warmupFor,
  workoutStats,
} from '../../../lib/workoutLogic';
import { useWorkoutStore, workoutStore, type ActiveSession } from '../../../lib/workoutStore';
import { ExerciseCard, type CardGroup } from './ExerciseCard';
import { GentleNotice } from './GentleNotice';
import { ExerciseInfoSheet } from './ExerciseInfoSheet';
import { GymModeView } from './GymModeView';
import { useElapsed, useWakeLock } from './hooks';
import { RestTimerBar } from './RestTimerBar';
import { SyncStatusBadge } from './SyncStatusBadge';

const setSets = (fn: (sets: WorkoutSet[]) => WorkoutSet[]) =>
  workoutStore.update((s) => ({ ...s, workout: { ...s.workout, sets: fn(s.workout.sets) } }));

/** Phase 20 : opération sur les séries et les groupes (supersets / circuits) de la séance. */
const setGrouped = (fn: (sets: WorkoutSet[], groups: ExerciseGroup[]) => { sets: WorkoutSet[]; groups: ExerciseGroup[] }) =>
  workoutStore.update((s) => {
    const r = fn(s.workout.sets, s.workout.groups ?? []);
    return { ...s, workout: { ...s.workout, sets: r.sets, groups: r.groups } };
  });

function NoActiveSession() {
  const { t } = useTranslation(['training', 'common']);
  const navigate = useNavigate();
  const { start, starting } = useStartWorkout();
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-lg flex-col justify-center px-4">
      <EmptyState
        icon={<IconTraining />}
        title={t('session.noneTitle')}
        description={t('session.noneText')}
        action={
          <div className="flex flex-col gap-2">
            <Button
              block
              size="lg"
              loading={starting}
              data-testid="start-empty-workout"
              onClick={() => void start({ name: t('session.nameOfDay', { date: formatShortDate(new Date()) }) })}
            >
              {t('session.startEmpty')}
            </Button>
            <Button variant="secondary" block onClick={() => navigate('/entrainement')}>
              {t('session.backToTraining')}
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

function GymModeIcon() {
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <path d="M7 12h10M7 10v4M17 10v4" />
    </svg>
  );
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
  const { t } = useTranslation(['training', 'common']);
  const navigate = useNavigate();
  const toast = useToast();
  const qc = useQueryClient();
  const comfort = useComfort();
  const gymMode = useGymMode();
  const { workout } = session;
  const elapsed = useElapsed(workout.started_at);
  const timer = useRestTimerState();
  // Écran gardé allumé pendant toute la séance (mode normal et mode salle).
  useWakeLock(true);

  const [picker, setPicker] = useState(false);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [finishOpen, setFinishOpen] = useState(false);
  const [discardOpen, setDiscardOpen] = useState(false);
  const [removeOrder, setRemoveOrder] = useState<number | null>(null);
  const [finishing, setFinishing] = useState(false);
  const [groupKey, setGroupKey] = useState<string | null>(null);
  const groups = workout.groups ?? [];
  const editingGroup = groups.find((g) => g.key === groupKey) ?? null;
  const unit = getUnitPreferences().system;

  /** Superset / circuit d'un bloc : libellé, tour en cours, exercice à enchaîner ou repos après le tour. */
  const cardGroup = (i: number): CardGroup | undefined => {
    const b = blocks[i];
    const ref = b ? (b.sets.find((x) => !x.done && !x.is_warmup) ?? b.sets.filter((x) => !x.is_warmup).at(-1) ?? b.sets[0]) : undefined;
    const pos = ref ? groupPosition(workout.sets, groups, ref.id) : null;
    const g = pos ? groups.find((x) => x.key === pos.key) : undefined;
    if (!pos || !g) return undefined;
    const nextBlock = blocks[i + 1];
    const chainTo =
      pos.member < pos.members - 1 && nextBlock ? (session.exercises[nextBlock.exercise_id]?.name ?? t('exercise')) : null;
    return { label: pos.label, kind: pos.kind, round: pos.round, rounds: pos.rounds, chainTo, rest_s: g.rest_s };
  };

  const blocks = useMemo(() => groupByExercise(workout.sets), [workout.sets]);
  const stats = useMemo(() => workoutStats(workout.sets), [workout.sets]);
  const locations = useGymLocations();
  const [locationOpen, setLocationOpen] = useState(false);
  const location =
    workout.location_id != null ? locations.data?.find((l) => l.id === workout.location_id) : defaultLocation(locations.data);
  // Matériel du lieu : réseau / cache React Query, sinon copie enregistrée avec la séance (hors ligne).
  const gear: GymEquipment[] = location?.equipment ?? session.gear ?? [];

  /** Équipement courant d'un bloc : celui des séries restantes (sinon de la dernière série faite). */
  const equipmentOf = (order: number): GymEquipment | null => {
    const b = blocks.find((x) => x.order === order);
    if (!b) return null;
    const ref = b.sets.find((x) => !x.done && !x.is_warmup) ?? b.sets.find((x) => !x.done) ?? b.sets[b.sets.length - 1];
    const id = ref?.equipment_id ?? null;
    return id !== null ? (gear.find((g) => g.id === id) ?? null) : null;
  };
  const srcFor = (order: number) => {
    const b = blocks.find((x) => x.order === order);
    return loadSourceFor(equipmentOf(order), b ? session.exercises[b.exercise_id]?.equipment : undefined);
  };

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
    // « Non configuré » : equipment_ids=-1 (pas par défaut) ; calcul local identique hors ligne.
    const r = await fetchSuggestions({
      exercises: [{ ...base, equipment_id: opts.noEquipment ? COACH_EQUIPMENT_NONE : (opts.equipmentId ?? null) }],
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
      const res = toggleSetDone(s.workout.sets, setId, new Date().toISOString(), s.plan, s.workout.groups ?? []);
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
      if (summary.pending) toast.show(t('session.savedOffline'));
      navigate(summaryPath(summary.workout.id), { replace: true });
    } catch (e) {
      toast.show(e instanceof Error ? e.message : t('session.finishError'), { variant: 'error' });
      setFinishing(false);
    }
  };

  const onDiscard = async () => {
    restTimer.skip();
    await workoutStore.discard();
    void qc.invalidateQueries();
    toast.show(t('session.discarded'));
    navigate('/entrainement', { replace: true });
  };

  const sheets = (
    <>
      <FinishSheet
        open={finishOpen}
        onClose={() => setFinishOpen(false)}
        pending={stats.pending_sets}
        doneSets={stats.done_sets}
        loading={finishing}
        onConfirm={(drop) => void onFinish(drop)}
      />
    </>
  );

  if (gymMode.on) {
    return (
      <>
        <GymModeView
          session={session}
          elapsed={elapsed}
          status={status}
          lastError={lastError}
          srcFor={srcFor}
          onChangeSet={(id, patch) => setSets((sets) => updateSet(sets, id, patch))}
          onToggleDone={onToggleDone}
          onExit={() => gymMode.set(false)}
          onFinish={() => setFinishOpen(true)}
        />
        {sheets}
      </>
    );
  }

  return (
    <div className={cn('mx-auto min-h-[100dvh] max-w-lg lg:max-w-5xl', timer ? (comfort ? 'pb-60' : 'pb-40') : 'pb-safe')}>
      <header className="sticky top-safe z-30 border-b border-divider bg-bg/95 px-3 pb-2 pt-1 backdrop-blur">
        {/* Titre de l'écran pour les lecteurs d'écran (le nom reste modifiable dans le champ ci-dessous). */}
        <h1 className="sr-only">{workout.name || t('session.defaultName')}</h1>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => navigate('/entrainement')}
            aria-label={t('session.backAria')}
            className="-ms-2 flex min-h-touch min-w-touch items-center justify-center rounded-full active:bg-surface2"
          >
            <IconBack />
          </button>
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-3xl font-bold leading-none tabular-nums" data-testid="session-elapsed" aria-label={t('session.elapsed')}>
              {formatDuration(elapsed)}
            </span>
            <SyncStatusBadge status={status} title={lastError ?? undefined} />
          </div>
          <Button size="md" onClick={() => setFinishOpen(true)} data-testid="session-finish">
            {t('session.finish')}
          </Button>
        </div>
        {/* Nom de la séance et bouton « Mode salle » sur une 2e ligne : le chrono et l'état de synchro gardent leur place. */}
        <div className="mt-1 flex items-center gap-2">
        <input
          type="text"
          value={workout.name}
          maxLength={100}
          onChange={(e) => {
            const name = e.target.value;
            workoutStore.update((s) => ({ ...s, workout: { ...s.workout, name } }));
          }}
          aria-label={t('session.nameAria')}
          data-testid="session-name"
          className="min-h-touch min-w-0 flex-1 text-ellipsis rounded-lg bg-transparent px-1 text-xl font-semibold text-text focus:bg-surface2 focus:outline-none"
        />
          <Button
            variant="secondary"
            size="md"
            onClick={() => gymMode.set(true)}
            data-testid="gym-mode-toggle"
            aria-label={t('gym.enterAria')}
            icon={<GymModeIcon />}
            className="shrink-0"
          >
            <span className="hidden min-[400px]:inline">{t('gym.toggle')}</span>
          </Button>
        </div>
      </header>

      <main className="flex flex-col gap-3 px-3 pt-3">
        {gymMode.suggest && (
          <div className="flex flex-col gap-3 rounded-2xl border-2 border-accent/60 bg-accent/10 p-4 sm:flex-row sm:items-center" data-testid="gym-mode-suggest">
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold">{t('gym.suggestTitle')}</p>
              <p className="text-sm text-muted">{t('gym.suggestText')}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => gymMode.set(false)} data-testid="gym-mode-suggest-dismiss">
                {t('gym.suggestNo')}
              </Button>
              <Button onClick={() => gymMode.set(true)} data-testid="gym-mode-suggest-accept" icon={<GymModeIcon />}>
                {t('gym.suggestYes')}
              </Button>
            </div>
          </div>
        )}
        {/* Phase 18 : exercices doux (sans charge) — rappel de prudence, sans conseil médical. */}
        {Object.values(session.exercises).some((e) => e.loadable === false) && <GentleNotice />}
        {blocks.length === 0 && <EmptyState title={t('session.emptyTitle')} description={t('session.emptyText')} className="py-8" />}
        {(locations.data?.length ?? 0) > 1 || location ? (
          <button
            type="button"
            onClick={() => setLocationOpen(true)}
            disabled={(locations.data?.length ?? 0) < 2}
            data-testid="session-location"
            className="flex min-h-touch items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 text-start disabled:opacity-100"
          >
            <span className="text-sm text-muted">{t('session.location')}</span>
            <span className="min-w-0 break-words font-semibold">{location?.name ?? '—'}</span>
          </button>
        ) : null}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 lg:items-start">
          {blocks.map((b, i) => {
            const eq = equipmentOf(b.order);
            const info = session.exercises[b.exercise_id];
            const src = loadSourceFor(eq, info?.equipment);
            const group = cardGroup(i);
            const nextKey = blocks[i + 1]?.sets[0]?.group_key ?? null;
            const ownKey = b.sets[0]?.group_key ?? null;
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
                src={src}
                group={group}
                canLinkNext={i < blocks.length - 1 && (ownKey === null || ownKey !== nextKey)}
                onLinkNext={() => setGrouped((sets, gs) => linkWithNext(sets, gs, b.order))}
                onUnlink={() => setGrouped((sets, gs) => unlinkExercise(sets, gs, b.order))}
                onGroupSettings={() => setGroupKey(ownKey)}
                warmup={warmupFor(b, info, src, unit)}
                barbell={isBarbellExercise(info?.equipment, src)}
                onAddWarmup={() => {
                  setSets((sets) => insertWarmup(sets, b.order, warmupFor(b, info, src, unit)));
                  toast.show(t('warmup.added'), { variant: 'success' });
                }}
                onChangeEquipment={(id) => void onChangeEquipment(b.order, b.exercise_id, id)}
                comfort={comfort}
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
        </div>

        <Button variant="secondary" size="lg" block icon={<IconPlus />} onClick={() => setPicker(true)} data-testid="session-add-exercise">
          {t('session.addExercise')}
        </Button>

        {!comfort && (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">{t('session.notes')}</span>
            <textarea
              value={workout.notes ?? ''}
              maxLength={2000}
              rows={3}
              placeholder={t('session.notesPlaceholder')}
              onChange={(e) => {
                const notes = e.target.value;
                workoutStore.update((s) => ({ ...s, workout: { ...s.workout, notes } }));
              }}
              data-testid="session-notes"
              className="rounded-xl border border-border bg-surface2 p-3 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
            />
          </label>
        )}

        <Button variant="ghost" block className="mb-4 text-danger" onClick={() => setDiscardOpen(true)} data-testid="session-discard">
          {t('session.discard')}
        </Button>
      </main>

      <RestTimerBar />

      <BottomSheet open={locationOpen} onClose={() => setLocationOpen(false)} title={t('session.locationTitle')}>
        <ul className="flex flex-col gap-2 pb-2" role="radiogroup" aria-label={t('session.locationTitle')}>
          {(locations.data ?? []).map((l) => (
            <li key={l.id}>
              <button
                type="button"
                role="radio"
                aria-checked={l.id === location?.id}
                data-testid="session-location-option"
                onClick={() => void onChangeLocation(l.id)}
                className={cn(
                  'flex min-h-touch-lg w-full items-center justify-between gap-3 rounded-xl border px-4 text-start',
                  l.id === location?.id ? 'border-accent bg-accent/10' : 'border-border bg-surface2',
                )}
              >
                <span className="font-semibold">{l.name}</span>
                <span className="text-sm text-muted">{t('session.equipmentCount', { count: l.equipment.length })}</span>
              </button>
            </li>
          ))}
        </ul>
      </BottomSheet>
      <ExercisePicker open={picker} onClose={() => setPicker(false)} onSelect={(ex) => void onPick(ex)} />
      <GroupSettingsSheet
        group={editingGroup}
        showRounds={false}
        onClose={() => setGroupKey(null)}
        onApply={(patch) => {
          const key = groupKey;
          workoutStore.update((s) => ({
            ...s,
            workout: {
              ...s.workout,
              groups: (s.workout.groups ?? []).map((g) => (g.key === key ? { ...g, kind: patch.kind, rest_s: patch.rest_s } : g)),
            },
          }));
          setGroupKey(null);
        }}
      />
      <ExerciseInfoSheet exerciseId={infoId} local={infoId ? session.exercises[infoId] : undefined} onClose={() => setInfoId(null)} />
      {sheets}
      <ConfirmSheet
        open={discardOpen}
        title={t('session.discardTitle')}
        message={t('session.discardText')}
        confirmLabel={t('session.discardConfirm')}
        onClose={() => setDiscardOpen(false)}
        onConfirm={() => void onDiscard()}
      />
      <ConfirmSheet
        open={removeOrder !== null}
        title={t('session.removeExerciseTitle')}
        message={t('session.removeExerciseText')}
        confirmLabel={t('session.removeExerciseConfirm')}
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
  const { t } = useTranslation(['training', 'common']);
  const [keep, setKeep] = useState(false);
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('finish.title')}
      footer={
        <div className="flex gap-3 pb-3">
          <Button variant="secondary" block onClick={onClose}>
            {t('finish.continue')}
          </Button>
          <Button block loading={loading} onClick={() => onConfirm(!keep)} data-testid="finish-confirm">
            {t('session.finish')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {doneSets === 0 && <p className="text-carbs">{t('finish.noneDone')}</p>}
        {pending > 0 ? (
          <>
            <p className="text-muted">{t('finish.pending', { count: pending })}</p>
            <div role="radiogroup" aria-label={t('finish.pendingGroup')} className="flex flex-col gap-2">
              {[
                { value: false, label: t('finish.drop'), hint: t('finish.dropHint') },
                { value: true, label: t('finish.keep'), hint: t('finish.keepHint') },
              ].map((o) => (
                <button
                  key={String(o.value)}
                  type="button"
                  role="radio"
                  aria-checked={keep === o.value}
                  data-testid={o.value ? 'finish-keep-undone' : 'finish-drop-undone'}
                  onClick={() => setKeep(o.value)}
                  className={cn(
                    'flex min-h-touch-lg flex-col items-start justify-center rounded-xl border px-4 py-2 text-start',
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
          <p className="text-muted">{t('finish.allDone')}</p>
        )}
      </div>
    </BottomSheet>
  );
}
