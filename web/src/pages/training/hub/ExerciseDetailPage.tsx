import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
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
import { Button, Card, ErrorState, NumberField, PageHeader } from '../../../components';
import { TimeChart } from '../../../components/body/TimeChart';
import { ExerciseThumb } from '../../../components/training';
import { formatDateWithYear, formatKg, formatNumber } from '../../../lib/format';
import { KIND_LABELS, kgText, nextTargetText, reasonText, seriesText } from '../../../lib/coach';
import { LEVEL_LABELS, formatVolume } from './labels';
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
  const data = useMemo(
    () =>
      [...progress.sessions]
        .sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
        .map((s) => ({ t: Date.parse(s.date), e1rm: s.best_e1rm_kg, weight: s.best_weight_kg, volume: s.volume_kg })),
    [progress.sessions],
  );
  const r = progress.records;

  if (data.length === 0) {
    return (
      <Card title="Progression">
        <p className="text-sm text-muted">Aucune séance enregistrée pour cet exercice. Votre progression apparaîtra ici.</p>
      </Card>
    );
  }

  return (
    <>
      {r && (
        <Card title="Records" data-testid="exercise-records">
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-xs text-muted">Charge max</dt>
              <dd className="text-lg font-bold tabular-nums">{formatKg(r.max_weight_kg)}</dd>
              <dd className="text-xs tabular-nums text-muted">
                × {r.max_weight_reps} · {formatDateWithYear(r.max_weight_date)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">1RM estimé</dt>
              <dd className="text-lg font-bold tabular-nums">{formatKg(r.best_e1rm_kg)}</dd>
              <dd className="text-xs text-muted">{formatDateWithYear(r.best_e1rm_date)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Meilleur volume</dt>
              <dd className="text-lg font-bold tabular-nums">{formatVolume(r.best_volume_kg)}</dd>
              <dd className="text-xs text-muted">{formatDateWithYear(r.best_volume_date)}</dd>
            </div>
          </dl>
        </Card>
      )}
      <Card title="1RM estimé et charge max" data-testid="exercise-progress-chart">
        <TimeChart
          data={data}
          series={[
            { key: 'e1rm', name: '1RM estimé', dots: data.length < 20 },
            { key: 'weight', name: 'Charge max', color: '#4FC3F7', dots: data.length < 20 },
          ]}
          unit="kg"
          ariaLabel="Évolution du 1RM estimé et de la charge maximale par séance"
        />
        <div className="mt-2 flex gap-4 text-xs text-muted">
          <span className="flex items-center gap-1">
            <span className="h-2 w-4 rounded bg-accent-fill" aria-hidden="true" /> 1RM estimé
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-4 rounded bg-protein" aria-hidden="true" /> Charge max
          </span>
        </div>
      </Card>
      <Card title="Volume par séance">
        <TimeChart
          data={data}
          series={[{ key: 'volume', name: 'Volume', color: '#FFB74D', dots: data.length < 20 }]}
          unit="kg"
          decimals={0}
          ariaLabel="Évolution du volume par séance"
        />
      </Card>
    </>
  );
}

function LastSection({ last }: { last: LastPerformance | null }) {
  let n = 0;
  const working = last?.sets.filter((s) => !s.is_warmup) ?? [];
  return (
    <Card title="Dernière performance" data-testid="exercise-last">
      {!last ? (
        <p className="text-sm text-muted">Jamais réalisé pour l’instant.</p>
      ) : (
        <>
          <p className="text-sm text-muted">{formatDateWithYear(last.date)}</p>
          {last.equipment_match === false && <p className="text-sm text-carbs">Pas encore fait avec cet équipement : dernière séance tout équipement.</p>}
          {working.length > 0 && (
            <p className="mb-2 text-lg font-bold tabular-nums" data-testid="exercise-last-series">
              {seriesText(working)}
            </p>
          )}
          <ol className="flex flex-col gap-1">
            {last.sets.map((s, i) => (
              <li key={i} className="flex justify-between tabular-nums">
                <span className="text-muted">{s.is_warmup ? 'Échauffement' : `Série ${++n}`}</span>
                <span className="font-medium">
                  {s.weight_kg !== null ? formatKg(s.weight_kg, 3) : 'Poids du corps'} × {s.reps ?? '–'}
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
  const history = useExerciseHistory(exerciseId, equipmentId);
  const sessions = history.data?.pages.flatMap((p) => p.sessions) ?? [];
  if (history.isPending) return null;
  if (history.isError) {
    return (
      <Card title="Historique">
        <p className="text-sm text-muted">{errorMessage(history.error)}</p>
      </Card>
    );
  }
  if (sessions.length === 0) return null;
  return (
    <Card title="Historique série par série" data-testid="exercise-history">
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
                {where && <span className="truncate">{where}</span>}
              </p>
              {working.length > 0 && (
                <p className="text-lg font-bold tabular-nums" data-testid="exercise-history-series">
                  {seriesText(working)}
                </p>
              )}
              {warm.length > 0 && (
                <p className="text-sm tabular-nums text-muted">
                  Échauffement : {warm.map((x) => (x.weight_kg != null && x.weight_kg > 0 ? `${kgText(x.weight_kg)} × ${x.reps ?? '–'}` : `${x.reps ?? '–'}`)).join(', ')}
                </p>
              )}
              {target && (
                <p className="text-sm tabular-nums text-muted">
                  Cible du coach :{' '}
                  {working.every((x) => x.target_weight_kg == null)
                    ? `série test, ${working.flatMap((x) => (x.target_reps != null ? [x.target_reps] : [])).join(', ')} rép.`
                    : seriesText(working.filter((x) => x.target_reps != null).map((x) => ({ reps: x.target_reps ?? null, weight_kg: x.target_weight_kg ?? null })))}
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
          Voir plus
        </Button>
      )}
    </Card>
  );
}

function allEquipment(locations: ReadonlyArray<GymLocation> | undefined) {
  return (locations ?? []).flatMap((l) => l.equipment.map((e) => ({ e, label: `${l.name} — ${e.name} (${KIND_LABELS[e.kind].toLowerCase()})` })));
}

/** Coach : fourchette de répétitions modifiable et prochaine cible. */
function CoachCard({ exercise, equipmentId }: { exercise: Exercise; equipmentId: number | null }) {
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
      setError('Répétitions de 1 à 100, séries de 1 à 10.');
      return;
    }
    if (min > max) {
      setError('Le minimum doit être inférieur ou égal au maximum.');
      return;
    }
    setError(null);
    save.mutate({ rep_min: min, rep_max: max, work_sets: sets }, { onError: (e) => setError(errorMessage(e)) });
  };

  const sourceLabel: Record<string, string> = {
    custom: 'réglée par vous',
    template: 'du modèle',
    program: 'de votre programme',
    goal: 'selon votre objectif',
  };

  return (
    <Card title="Coach" data-testid="exercise-coach">
      {suggestion.data && (
        <div className="mb-4 rounded-xl bg-accent/10 p-3">
          <p className="text-lg font-bold tabular-nums text-accent" data-testid="exercise-next-target">
            {nextTargetText(suggestion.data)}
          </p>
          <p className="text-sm">{reasonText(suggestion.data)}</p>
          {suggestion.data.stagnation && (
            <p className="mt-1 text-sm font-semibold text-danger" data-testid="stagnation-badge">
              Stagnation sur les 3 dernières séances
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
            Fourchette de répétitions {sourceLabel[target.data.source] ?? ''} (double progression : quand toutes les séries atteignent le maximum, la
            charge augmente).
          </p>
          <div className="grid grid-cols-3 gap-2">
            <NumberField label="Min." value={min} onChange={setMin} integer decimals={0} data-testid="exercise-target-min" />
            <NumberField label="Max." value={max} onChange={setMax} integer decimals={0} data-testid="exercise-target-max" />
            <NumberField label="Séries" value={sets} onChange={setSets} integer decimals={0} data-testid="exercise-target-sets" />
          </div>
          {error && (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            {target.data.source === 'custom' && (
              <Button variant="ghost" loading={reset.isPending} onClick={() => reset.mutate()} data-testid="exercise-target-reset">
                Par défaut
              </Button>
            )}
            <Button block loading={save.isPending} onClick={submit} data-testid="exercise-target-save">
              Enregistrer
            </Button>
          </div>
          {save.isSuccess && !save.isPending && (
            <p role="status" className="mt-2 text-sm text-accent">
              Fourchette enregistrée.
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** `/entrainement/exercices/:id` : fiche exercice (images, muscles, consignes, progression, records). */
export function ExerciseDetailPage() {
  const { id } = useParams();
  const exercise = useExercise(id);
  const meta = useExerciseMeta();
  const [equipmentId, setEquipmentId] = useState<number | null>(null);
  const progress = useExerciseProgress(id, equipmentId);
  const last = useExerciseLast(id, equipmentId);
  const locations = useGymLocations();
  const gear = allEquipment(locations.data);

  if (exercise.isPending) {
    return (
      <>
        <PageHeader title="Exercice" back />
        <LoadingBlock />
      </>
    );
  }
  if (exercise.isError) {
    return (
      <>
        <PageHeader title="Exercice" back />
        <ErrorState error={exercise.error} onRetry={() => void exercise.refetch()} />
      </>
    );
  }
  const ex = exercise.data;
  const m = meta.data;

  return (
    <>
      <PageHeader title={ex.name} subtitle={ex.name !== ex.name_en ? ex.name_en : undefined} back />
      <div className="flex flex-col gap-4 pb-4">
        <ExerciseImages exercise={ex} />
        <Card>
          <div className="mb-3 flex flex-wrap gap-2">
            <Badge>{LEVEL_LABELS[ex.level]}</Badge>
            <Badge>{metaLabel(m?.categories, ex.category)}</Badge>
            {ex.custom && <Badge tone="accent">Perso</Badge>}
          </div>
          <dl className="flex flex-col gap-2 text-sm">
            <div>
              <dt className="text-muted">Muscles principaux</dt>
              <dd className="font-medium">{ex.primary_muscles.map((k) => metaLabel(m?.muscles, k)).join(', ') || '–'}</dd>
            </div>
            {ex.secondary_muscles.length > 0 && (
              <div>
                <dt className="text-muted">Muscles secondaires</dt>
                <dd className="font-medium">{ex.secondary_muscles.map((k) => metaLabel(m?.muscles, k)).join(', ')}</dd>
              </div>
            )}
            <div>
              <dt className="text-muted">Matériel</dt>
              <dd className="font-medium">{ex.equipment ? metaLabel(m?.equipment, ex.equipment) : 'Aucun'}</dd>
            </div>
          </dl>
        </Card>

        {gear.length > 0 && (
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium text-muted">Équipement</span>
            <select
              data-testid="exercise-equipment-filter"
              value={equipmentId ?? ''}
              onChange={(e) => setEquipmentId(e.target.value ? Number(e.target.value) : null)}
              className="min-h-touch rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none"
            >
              <option value="">Tous les équipements</option>
              {gear.map(({ e, label }) => (
                <option key={e.id} value={e.id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
        <CoachCard exercise={ex} equipmentId={equipmentId} />
        {progress.isPending ? (
          <LoadingBlock />
        ) : progress.isError ? (
          <Card title="Progression">
            <p className="text-sm text-muted">{errorMessage(progress.error)}</p>
          </Card>
        ) : (
          <ProgressSection progress={progress.data} />
        )}
        {last.isSuccess && <LastSection last={last.data} />}
        <HistoryList exerciseId={ex.id} equipmentId={equipmentId} />

        <Card title="Consignes">
          {ex.instructions.length === 0 ? (
            <p className="text-sm text-muted">Aucune consigne.</p>
          ) : (
            <>
              {ex.instructions_lang === 'en' && (
                <p className="mb-2 text-sm text-muted" data-testid="exercise-instructions-en">
                  Consignes d’origine en anglais.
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
        {progress.isSuccess && progress.data.sessions.length > 0 && (
          <p className="text-center text-xs text-muted">
            {formatNumber(progress.data.sessions.length, 0)} séance{progress.data.sessions.length > 1 ? 's' : ''} enregistrée
            {progress.data.sessions.length > 1 ? 's' : ''}
          </p>
        )}
      </div>
    </>
  );
}
