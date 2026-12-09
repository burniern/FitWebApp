import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Exercise, ExerciseProgress, GymLocation, LastPerformance } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useExerciseSuggestion, useExerciseTarget, useGymLocations, useResetExerciseTarget, useSaveExerciseTarget } from '../../../api/coach';
import {
  metaLabel,
  useExercise,
  useExerciseLast,
  useExerciseHistory,
  useExerciseMeta,
  useExerciseProgress,
} from '../../../api/training';
import { Button, Card, ErrorState, NumberField, PageHeader, useWideLayout } from '../../../components';
import { TimeChart } from '../../../components/body/TimeChart';
import { ExerciseThumb } from '../../../components/training';
import { formatDateWithYear, formatNumber } from '../../../lib/format';
import { kgText, kindLabel, nextTargetText, reasonText, seriesText } from '../../../lib/coach';
import { usePreferences } from '../../../lib/preferences';
import { kgToLb, unitPreferencesOf } from '../../../lib/units';
import { weightText, weightUnit } from '../../../lib/weight';
import { formatVolume, levelLabel } from './labels';
import { formatHold } from '../../../lib/workoutLogic';
import { Badge, LoadingBlock } from './ui';

/** Alterne les images (début / fin du mouvement) toutes les secondes pour simuler l'animation. */
function ExerciseImages({ exercise }: { exercise: Exercise }) {
  const [index, setIndex] = useState(0);
  const count = exercise.images.length;
  useEffect(() => {
    if (count < 2) return;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) return;
    const t = setInterval(() => setIndex((i) => (i + 1) % count), 1000);
    return () => clearInterval(t);
  }, [count]);

  if (count === 0) {
    return (
      <div className="flex justify-center">
        <ExerciseThumb name={exercise.name} size={120} />
      </div>
    );
  }
  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-surface2" data-testid="exercise-images">
      {exercise.images.map((src, i) => (
        <img
          key={src}
          src={src}
          alt={i === 0 ? exercise.name : ''}
          aria-hidden={i === 0 ? undefined : true}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-200"
          style={{ opacity: i === index % count ? 1 : 0 }}
        />
      ))}
    </div>
  );
}

function ProgressSection({ progress }: { progress: ExerciseProgress }) {
  const { t } = useTranslation(['training', 'common']);
  const units = unitPreferencesOf(usePreferences());
  const imperial = units.system === 'imperial';
  // Graphiques dans l'unité de l'utilisateur (données toujours reçues en kg).
  const data = useMemo(() => {
    const w = (kg: number | null) => (kg === null ? null : imperial ? kgToLb(kg) : kg);
    return [...progress.sessions]
      .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
      .map((s) => ({ t: Date.parse(s.date), e1rm: w(s.best_e1rm_kg), weight: w(s.best_weight_kg), volume: w(s.volume_kg) }));
  }, [progress.sessions, imperial]);
  const r = progress.records;
  const unit = weightUnit(units);

  if (data.length === 0) {
    return (
      <Card title={t('detail.progress')}>
        <p className="text-sm text-muted">{t('detail.noProgress')}</p>
      </Card>
    );
  }

  return (
    <>
      {r && (
        <Card title={t('detail.records')} data-testid="exercise-records">
          <dl className="grid grid-cols-1 gap-3 text-center min-[400px]:grid-cols-3">
            {r.max_weight_kg > 0 && (
              <>
                <div>
                  <dt className="text-xs text-muted">{t('records.weight')}</dt>
                  <dd className="text-lg font-bold tabular-nums">{weightText(r.max_weight_kg)}</dd>
                  <dd className="text-xs tabular-nums text-muted">
                    × {r.max_weight_reps} · {formatDateWithYear(r.max_weight_date)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">{t('records.e1rm')}</dt>
                  <dd className="text-lg font-bold tabular-nums">{weightText(r.best_e1rm_kg)}</dd>
                  <dd className="text-xs text-muted">{formatDateWithYear(r.best_e1rm_date)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted">{t('detail.bestVolume')}</dt>
                  <dd className="text-lg font-bold tabular-nums">{formatVolume(r.best_volume_kg)}</dd>
                  <dd className="text-xs text-muted">{formatDateWithYear(r.best_volume_date)}</dd>
                </div>
              </>
            )}
            {r.max_reps ? (
              <div data-testid="exercise-record-reps">
                <dt className="text-xs text-muted">{t('records.reps')}</dt>
                <dd className="text-lg font-bold tabular-nums">{t('set.repsOnly', { count: r.max_reps })}</dd>
                {r.max_reps_date && <dd className="text-xs text-muted">{formatDateWithYear(r.max_reps_date)}</dd>}
              </div>
            ) : null}
            {r.max_duration_s ? (
              <div data-testid="exercise-record-hold">
                <dt className="text-xs text-muted">{t('records.duration')}</dt>
                <dd className="text-lg font-bold tabular-nums">{formatHold(r.max_duration_s)}</dd>
                {r.max_duration_date && <dd className="text-xs text-muted">{formatDateWithYear(r.max_duration_date)}</dd>}
              </div>
            ) : null}
          </dl>
        </Card>
      )}
      <Card title={t('detail.chartTitle')} data-testid="exercise-progress-chart">
        <TimeChart
          data={data}
          series={[
            { key: 'e1rm', name: t('records.e1rm'), dots: data.length < 20 },
            { key: 'weight', name: t('records.weight'), color: 'protein', dots: data.length < 20 },
          ]}
          unit={unit}
          ariaLabel={t('detail.chartAria')}
        />
        <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
          <span className="flex items-center gap-1">
            <span className="h-2 w-4 rounded bg-accent" aria-hidden="true" /> {t('records.e1rm')}
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-4 rounded bg-protein" aria-hidden="true" /> {t('records.weight')}
          </span>
        </div>
      </Card>
      <Card title={t('detail.volumeChart')}>
        <TimeChart
          data={data}
          series={[{ key: 'volume', name: t('stats.volume'), color: 'carbs', dots: data.length < 20 }]}
          unit={unit}
          decimals={0}
          ariaLabel={t('detail.volumeAria')}
        />
      </Card>
    </>
  );
}

function LastSection({ last }: { last: LastPerformance | null }) {
  const { t } = useTranslation(['training', 'common']);
  let n = 0;
  const working = last?.sets.filter((s) => !s.is_warmup) ?? [];
  return (
    <Card title={t('detail.last')} data-testid="exercise-last">
      {!last ? (
        <p className="text-sm text-muted">{t('detail.never')}</p>
      ) : (
        <>
          <p className="text-sm text-muted">{formatDateWithYear(last.date)}</p>
          {last.equipment_match === false && <p className="text-sm text-carbs">{t('detail.otherEquipment')}</p>}
          {working.length > 0 && (
            <p className="mb-2 text-lg font-bold tabular-nums" data-testid="exercise-last-series">
              {seriesText(working)}
            </p>
          )}
          <ol className="flex flex-col gap-1">
            {last.sets.map((s, i) => (
              <li key={i} className="flex justify-between gap-3 tabular-nums">
                <span className="text-muted">{s.is_warmup ? t('set.warmup') : t('set.number', { n: ++n })}</span>
                <span className="font-medium">
                  {s.weight_kg !== null ? weightText(s.weight_kg) : t('history.bodyweight')} × {s.reps ?? '–'}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Card>
  );
}

/**
 * Historique série par série (docs/COACH.md §1) : une ligne « 60 kg × 12, 12, 10 » par séance, avec date, lieu et
 * équipement, échauffement et cible du coach ; du plus récent au plus ancien, « Voir plus » pour les suivantes.
 */
function HistoryList({ exerciseId, equipmentId }: { exerciseId: string; equipmentId: number | null }) {
  const { t } = useTranslation(['training', 'common']);
  const history = useExerciseHistory(exerciseId, equipmentId);
  const sessions = history.data?.pages.flatMap((p) => p.sessions) ?? [];
  if (history.isPending) return null;
  if (history.isError) {
    return (
      <Card title={t('history.title')}>
        <p className="text-sm text-muted">{errorMessage(history.error)}</p>
      </Card>
    );
  }
  if (sessions.length === 0) return null;
  return (
    <Card title={t('detail.historyTitle')} data-testid="exercise-history">
      <ol className="flex flex-col divide-y divide-divider">
        {sessions.map((s) => {
          const working = s.sets.filter((x) => !x.is_warmup);
          const warm = s.sets.filter((x) => x.is_warmup);
          const target = working.find((x) => x.target_reps != null || x.target_weight_kg != null);
          const where = [s.location?.name, ...s.equipment.map((e) => e.name)].filter(Boolean).join(' · ');
          return (
            <li key={s.workout_id} className="flex flex-col gap-0.5 py-3" data-testid="exercise-history-session">
              <p className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm text-muted">
                <span className="font-medium text-text">{formatDateWithYear(s.date)}</span>
                {where && <span className="break-words">{where}</span>}
              </p>
              {working.length > 0 && (
                <p className="text-lg font-bold tabular-nums" data-testid="exercise-history-series">
                  {seriesText(working)}
                </p>
              )}
              {warm.length > 0 && (
                <p className="text-sm tabular-nums text-muted">
                  {t('detail.warmup', {
                    list: warm.map((x) => (x.weight_kg != null && x.weight_kg > 0 ? `${kgText(x.weight_kg)} × ${x.reps ?? '–'}` : `${x.reps ?? '–'}`)).join(', '),
                  })}
                </p>
              )}
              {target && (
                <p className="text-sm tabular-nums text-muted">
                  {working.every((x) => x.target_weight_kg == null)
                    ? t('detail.coachTargetTest', { reps: working.flatMap((x) => (x.target_reps != null ? [x.target_reps] : [])).join(', ') })
                    : t('detail.coachTarget', {
                        value: seriesText(working.filter((x) => x.target_reps != null).map((x) => ({ reps: x.target_reps ?? null, weight_kg: x.target_weight_kg ?? null }))),
                      })}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {history.hasNextPage && (
        <Button
          variant="secondary"
          block
          className="mt-2"
          loading={history.isFetchingNextPage}
          onClick={() => void history.fetchNextPage()}
          data-testid="exercise-history-more"
        >
          {t('detail.seeMore')}
        </Button>
      )}
    </Card>
  );
}

function allEquipment(locations: ReadonlyArray<GymLocation> | undefined) {
  return (locations ?? []).flatMap((l) => l.equipment.map((e) => ({ e, location: l.name })));
}

/** Coach : fourchette de répétitions modifiable et prochaine cible. */
function CoachCard({ exercise, equipmentId }: { exercise: Exercise; equipmentId: number | null }) {
  const { t } = useTranslation(['training', 'common']);
  const target = useExerciseTarget(exercise.id);
  const save = useSaveExerciseTarget(exercise.id);
  const reset = useResetExerciseTarget(exercise.id);
  const suggestion = useExerciseSuggestion(exercise.id, equipmentId, exercise.equipment);
  const [min, setMin] = useState<number | null>(null);
  const [max, setMax] = useState<number | null>(null);
  const [sets, setSets] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (target.data) {
      setMin(target.data.rep_min);
      setMax(target.data.rep_max);
      setSets(target.data.work_sets);
    }
  }, [target.data]);

  const submit = () => {
    if (min === null || max === null || sets === null || min < 1 || max > 100 || sets < 1 || sets > 10) {
      setError(t('detail.targetErrorRange'));
      return;
    }
    if (min > max) {
      setError(t('detail.targetErrorOrder'));
      return;
    }
    setError(null);
    save.mutate({ rep_min: min, rep_max: max, work_sets: sets }, { onError: (e) => setError(errorMessage(e)) });
  };

  const source = target.data?.source;
  const sourceKey = source === 'custom' || source === 'template' || source === 'program' || source === 'goal' ? source : null;

  return (
    <Card title={t('detail.coach')} data-testid="exercise-coach">
      {suggestion.data && (
        <div className="mb-4 rounded-xl bg-accent/10 p-3">
          <p className="text-lg font-bold tabular-nums text-accent" data-testid="exercise-next-target">
            {nextTargetText(suggestion.data)}
          </p>
          <p className="text-sm">{reasonText(suggestion.data)}</p>
          {suggestion.data.stagnation && (
            <p className="mt-1 text-sm font-semibold text-danger" data-testid="stagnation-badge">
              {t('detail.stagnation')}
            </p>
          )}
        </div>
      )}
      {target.isPending ? (
        <LoadingBlock />
      ) : target.isError ? (
        <p className="text-sm text-muted">{errorMessage(target.error)}</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">
            {t('detail.rangeExplain', { source: sourceKey ? t(`detail.rangeSource.${sourceKey}`) : '' })}
          </p>
          <div className="grid grid-cols-3 gap-2">
            <NumberField label={t('detail.min')} value={min} onChange={setMin} integer decimals={0} data-testid="exercise-target-min" />
            <NumberField label={t('detail.max')} value={max} onChange={setMax} integer decimals={0} data-testid="exercise-target-max" />
            <NumberField label={t('stats.sets')} value={sets} onChange={setSets} integer decimals={0} data-testid="exercise-target-sets" />
          </div>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            {target.data.source === 'custom' && (
              <Button variant="ghost" loading={reset.isPending} onClick={() => reset.mutate()} data-testid="exercise-target-reset">
                {t('detail.reset')}
              </Button>
            )}
            <Button block loading={save.isPending} onClick={submit} data-testid="exercise-target-save">
              {t('common:actions.save')}
            </Button>
          </div>
          {save.isSuccess && !save.isPending && (
            <p role="status" className="mt-2 text-sm text-accent">
              {t('detail.rangeSaved')}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** `/entrainement/exercices/:id` : fiche exercice (images, muscles, consignes, progression, records) ; 2 colonnes sur PC. */
export function ExerciseDetailPage() {
  const { t, i18n } = useTranslation(['training', 'common']);
  const { id } = useParams();
  const exercise = useExercise(id);
  const meta = useExerciseMeta();
  const [equipmentId, setEquipmentId] = useState<number | null>(null);
  const progress = useExerciseProgress(id, equipmentId);
  const last = useExerciseLast(id, equipmentId);
  const locations = useGymLocations();
  const gear = allEquipment(locations.data);
  useWideLayout();

  if (exercise.isPending) {
    return (
      <>
        <PageHeader title={t('exercise')} back />
        <LoadingBlock />
      </>
    );
  }
  if (exercise.isError) {
    return (
      <>
        <PageHeader title={t('exercise')} back />
        <ErrorState error={exercise.error} onRetry={() => void exercise.refetch()} />
      </>
    );
  }
  const ex = exercise.data;
  const m = meta.data;

  return (
    <>
      <PageHeader title={ex.name} subtitle={ex.name !== ex.name_en ? ex.name_en : undefined} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <ExerciseImages exercise={ex} />
          <Card>
            <div className="mb-3 flex flex-wrap gap-2">
              <Badge>{levelLabel(ex.level)}</Badge>
              <Badge>{metaLabel(m?.categories, ex.category)}</Badge>
              {ex.custom && <Badge tone="accent">{t('custom')}</Badge>}
            </div>
            <dl className="flex flex-col gap-2 text-sm">
              <div>
                <dt className="text-muted">{t('detail.primary')}</dt>
                <dd className="font-medium">{ex.primary_muscles.map((k) => metaLabel(m?.muscles, k)).join(', ') || '–'}</dd>
              </div>
              {ex.secondary_muscles.length > 0 && (
                <div>
                  <dt className="text-muted">{t('detail.secondary')}</dt>
                  <dd className="font-medium">{ex.secondary_muscles.map((k) => metaLabel(m?.muscles, k)).join(', ')}</dd>
                </div>
              )}
              <div>
                <dt className="text-muted">{t('exerciseCreate.equipment')}</dt>
                <dd className="font-medium">{ex.equipment ? metaLabel(m?.equipment, ex.equipment) : t('exerciseCreate.noEquipment')}</dd>
              </div>
            </dl>
          </Card>
          <Card title={t('info.instructions')}>
            {ex.instructions.length === 0 ? (
              <p className="text-sm text-muted">{t('detail.noInstructions')}</p>
            ) : (
              <>
                {ex.instructions_lang === 'en' && i18n.language !== 'en' && (
                  <p className="mb-2 text-sm text-muted" data-testid="exercise-instructions-en">
                    {t('info.english')}
                  </p>
                )}
                <ol className="flex list-decimal flex-col gap-2 ps-5 text-sm leading-relaxed" lang={ex.instructions_lang}>
                  {ex.instructions.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </>
            )}
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          {gear.length > 0 && (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted">{t('detail.equipment')}</span>
              <select
                data-testid="exercise-equipment-filter"
                value={equipmentId ?? ''}
                onChange={(e) => setEquipmentId(e.target.value ? Number(e.target.value) : null)}
                className="min-h-touch rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none"
              >
                <option value="">{t('detail.allEquipment')}</option>
                {gear.map(({ e, location }) => (
                  <option key={e.id} value={e.id}>
                    {t('detail.equipmentOption', { location, name: e.name, kind: kindLabel(e.kind).toLocaleLowerCase() })}
                  </option>
                ))}
              </select>
            </label>
          )}
          <CoachCard exercise={ex} equipmentId={equipmentId} />
          {progress.isPending ? (
            <LoadingBlock />
          ) : progress.isError ? (
            <Card title={t('detail.progress')}>
              <p className="text-sm text-muted">{errorMessage(progress.error)}</p>
            </Card>
          ) : (
            <ProgressSection progress={progress.data} />
          )}
          {last.isSuccess && <LastSection last={last.data} />}
          <HistoryList exerciseId={ex.id} equipmentId={equipmentId} />
          {progress.isSuccess && progress.data.sessions.length > 0 && (
            <p className="text-center text-xs text-muted">
              {t('detail.sessionCount', { count: progress.data.sessions.length, formatted: formatNumber(progress.data.sessions.length, 0) })}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
