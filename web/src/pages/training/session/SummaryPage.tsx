import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { FinishWorkoutResponse, Workout } from '@shared/types';
import { api, errorMessage } from '../../../api/client';
import { trainingKeys, useExerciseMap, useSaveTemplate } from '../../../api/training';
import { BottomSheet, Button, ErrorState, Input, PageSpinner, useToast } from '../../../components';
import { ExerciseThumb, useExercise } from '../../../components/training';
import { formatDuration } from '../../../lib/format';
import { volumeText, weightText } from '../../../lib/weight';
import { exerciseOutcome, nextTargetText } from '../../../lib/coach';
import { formatHold, formatSetValue, groupByExercise, templateWithGroups, workoutStats } from '../../../lib/workoutLogic';
import { StretchFlow } from './StretchFlow';
import { useWorkoutStore, workoutStore, type CompletedSummary, type ExerciseInfo } from '../../../lib/workoutStore';

type RecordKind = FinishWorkoutResponse['records'][number]['kind'];
type BeatenRecord = FinishWorkoutResponse['records'][number];

/** Valeur d'un record : charge, volume, répétitions (poids du corps) ou durée tenue (phase 20). */
export function recordValueText(r: Pick<BeatenRecord, 'kind' | 'value'>, repsLabel: (n: number) => string): string {
  switch (r.kind) {
    case 'volume':
      return volumeText(r.value);
    case 'reps':
      return repsLabel(r.value);
    case 'duration':
      return formatHold(r.value);
    default:
      return weightText(r.value);
  }
}

function TrophyIcon({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3" />
    </svg>
  );
}

function ExerciseName({ id, info }: { id: string; info?: ExerciseInfo }) {
  const { t } = useTranslation(['training', 'common']);
  const q = useExercise(info ? null : id);
  return <>{info?.name ?? q.data?.name ?? t('exercise')}</>;
}

/** Récapitulatif d'une séance terminée (depuis l'état local, sinon le serveur). */
export function SummaryPage() {
  const { t } = useTranslation(['training', 'common']);
  const { id = '' } = useParams<{ id: string }>();
  const { summary, loaded } = useWorkoutStore();
  const local = summary && summary.workout.id === id ? summary : null;
  const remote = useQuery<Workout>({
    queryKey: trainingKeys.workout(id),
    queryFn: () => api<Workout>('GET', `/api/workouts/${id}`),
    enabled: loaded && !local,
  });

  if (local) return <SummaryView data={local} />;
  if (!loaded || remote.isPending) return <PageSpinner />;
  if (remote.isError)
    return (
      <main className="mx-auto max-w-lg px-4">
        <ErrorState error={remote.error} onRetry={() => void remote.refetch()} title={t('summary.notFound')} />
      </main>
    );
  return <SummaryView data={{ workout: remote.data, exercises: {}, plan: {}, response: null, pending: false }} />;
}

function SummaryView({ data }: { data: CompletedSummary }) {
  const { t } = useTranslation(['training', 'common']);
  const navigate = useNavigate();
  const { workout, response } = data;
  const [saveOpen, setSaveOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retry = () => {
    setRetrying(true);
    void workoutStore.retryFinish().finally(() => setRetrying(false));
  };
  const stats = workoutStats(workout.sets);
  const duration =
    response?.summary.duration_s ??
    (workout.ended_at ? Math.max(0, (Date.parse(workout.ended_at) - Date.parse(workout.started_at)) / 1000) : null);
  const volumeKg = response?.summary.volume_kg ?? stats.volume_kg;
  const records = response?.records ?? [];
  const blocks = groupByExercise(workout.sets);
  const toast = useToast();
  // Toast « nouveau record » une seule fois, dès que la réponse du serveur est connue.
  const toasted = useRef(false);
  useEffect(() => {
    if (toasted.current || records.length === 0) return;
    toasted.current = true;
    toast.show(t('summary.recordToast', { count: records.length }), { variant: 'success' });
  }, [records.length, t, toast]);
  // Phase 20 : muscles travaillés (séries de travail validées) → étirements proposés.
  const ids = useMemo(() => [...new Set(workout.sets.map((s) => s.exercise_id))], [workout.sets]);
  const fetched = useExerciseMap(ids.filter((id) => !data.exercises[id]));
  const worked = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of workout.sets) {
      if (!s.done || s.is_warmup) continue;
      const muscles = data.exercises[s.exercise_id]?.primary_muscles ?? fetched.get(s.exercise_id)?.primary_muscles ?? [];
      for (const m of muscles) out[m] = (out[m] ?? 0) + 1;
    }
    return out;
  }, [workout.sets, data.exercises, fetched]);

  return (
    <div className="mx-auto min-h-[100dvh] max-w-lg px-4 pb-safe lg:max-w-3xl">
      <header className="pb-4 pt-6 text-center">
        <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-accent/15 text-accent">
          <TrophyIcon size={32} />
        </div>
        <h1 className="text-2xl font-bold">{t('summary.title')}</h1>
        <p className="text-muted">{workout.name}</p>
      </header>

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: t('stats.duration'), value: duration !== null ? formatDuration(duration) : '–', testid: 'summary-duration' },
          { label: t('stats.volume'), value: volumeText(volumeKg), testid: 'summary-volume' },
          { label: t('stats.sets'), value: String(response?.summary.set_count ?? stats.done_sets), testid: 'summary-sets' },
          { label: t('stats.exercises'), value: String(response?.summary.exercise_count ?? stats.exercise_count), testid: 'summary-exercises' },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl bg-surface p-4">
            <dt className="text-sm text-muted">{s.label}</dt>
            <dd className="text-2xl font-bold tabular-nums" data-testid={s.testid}>
              {s.value}
            </dd>
          </div>
        ))}
      </dl>

      {data.error && (
        <div role="alert" className="mt-4 flex flex-col gap-3 rounded-2xl border border-danger/40 bg-danger/10 p-4" data-testid="summary-error">
          <p className="text-sm">
            <span className="font-semibold text-danger">{t('summary.saveFailed')}</span>{' '}
            <span className="text-muted">{data.error}</span>
          </p>
          <Button variant="secondary" block loading={retrying} onClick={retry} data-testid="summary-retry">
            {t('common:actions.retry')}
          </Button>
        </div>
      )}

      <section className="mt-4 rounded-2xl bg-surface p-4" data-testid="summary-records">
        <h2 className="mb-2 flex items-center gap-2 font-semibold">
          <span className="text-accent">
            <TrophyIcon size={20} />
          </span>
          {t('summary.records')}
        </h2>
        {data.error ? (
          <p className="text-sm text-muted">{t('summary.recordsAfterSave')}</p>
        ) : data.pending ? (
          <p className="text-sm text-muted">{t('summary.recordsPending')}</p>
        ) : records.length === 0 ? (
          <p className="text-sm text-muted">{t('summary.noRecord')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {records.map((r) => (
              <li key={`${r.exercise_id}-${r.kind}`} className="flex items-center gap-3 rounded-xl bg-accent/10 p-3" data-testid="summary-record">
                <span className="text-accent">
                  <TrophyIcon />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{r.exercise_name}</span>
                  <span className="block text-sm text-muted">{t(`records.${r.kind satisfies RecordKind}`)}</span>
                </span>
                <span className="text-lg font-bold tabular-nums text-accent">
                  {recordValueText(r, (n) => t('set.repsOnly', { count: n }))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!data.error && <StretchFlow worked={worked} />}

      {blocks.length > 0 && (
        <section className="mt-4 flex flex-col gap-2">
          <h2 className="font-semibold">{t('stats.exercises')}</h2>
          {blocks.map((b) => {
            const info = data.exercises[b.exercise_id];
            const done = b.sets.filter((s) => s.done);
            const outcome = exerciseOutcome({
              exercise_id: b.exercise_id,
              sets: b.sets,
              suggestion: data.coach?.[b.exercise_id] ?? null,
              last: data.last?.[b.exercise_id] ?? null,
              catalog_equipment: info?.equipment ?? null,
              equipment: data.gear ?? [],
              reps_text: data.plan[b.exercise_id]?.reps ?? null,
              workout_id: workout.id,
              date: workout.started_at,
              measure: info?.measure,
              loadable: info?.loadable,
            });
            return (
              <div key={`${b.order}-${b.exercise_id}`} className="flex items-start gap-3 rounded-2xl bg-surface p-3" data-testid="summary-exercise">
                <ExerciseThumb src={info?.images[0]} name={info?.name ?? t('exercise')} size={44} />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-semibold">
                    <ExerciseName id={b.exercise_id} info={info} />
                  </p>
                  <p className="text-sm tabular-nums text-muted">
                    {done.length
                      ? done.map((s) => (s.is_warmup ? t('summary.warmupSet', { value: formatSetValue(s) }) : formatSetValue(s))).join(' · ')
                      : t('summary.noSetDone')}
                  </p>
                  {outcome.progress && (
                    <p className="text-sm font-medium" data-testid="summary-progress">
                      {outcome.progress}
                    </p>
                  )}
                  {outcome.next && (
                    <p className="mt-1 text-base font-semibold tabular-nums text-accent" data-testid="summary-next-target">
                      {nextTargetText(outcome.next)}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      <div className="sticky bottom-0 mt-6 flex flex-col gap-2 bg-bg pb-4 pt-2">
        {blocks.length > 0 && (
          <Button variant="secondary" block onClick={() => setSaveOpen(true)} data-testid="summary-save-template">
            {t('saveTemplate.title')}
          </Button>
        )}
        <Button size="lg" block onClick={() => navigate('/entrainement', { replace: true })} data-testid="summary-done">
          {t('summary.done')}
        </Button>
      </div>

      <SaveTemplateSheet open={saveOpen} onClose={() => setSaveOpen(false)} data={data} />
    </div>
  );
}

function SaveTemplateSheet({ open, onClose, data }: { open: boolean; onClose: () => void; data: CompletedSummary }) {
  const { t } = useTranslation(['training', 'common']);
  const [name, setName] = useState(data.workout.name);
  const toast = useToast();
  const save = useSaveTemplate();
  const submit = () => {
    const { exercises, groups } = templateWithGroups(data.workout.sets, data.workout.groups, data.plan);
    if (!name.trim() || exercises.length === 0) return;
    save.mutate(
      { input: { name: name.trim().slice(0, 100), notes: data.workout.notes, exercises, groups } },
      {
        onSuccess: () => {
          toast.show(t('saveTemplate.saved'), { variant: 'success' });
          onClose();
        },
      },
    );
  };
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('saveTemplate.title')}
      footer={
        <div className="pb-3">
          <Button block loading={save.isPending} disabled={!name.trim()} onClick={submit} data-testid="template-save">
            {t('common:actions.save')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        <Input label={t('saveTemplate.name')} value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <p className="text-sm text-muted">{t('saveTemplate.hint')}</p>

        {save.isError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(save.error)}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
