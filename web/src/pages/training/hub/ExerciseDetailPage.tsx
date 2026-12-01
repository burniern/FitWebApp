import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import type { Exercise, ExerciseProgress, LastPerformance } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useHealth } from '../../../api/hooks';
import {
  metaLabel,
  useExercise,
  useExerciseLast,
  useExerciseMeta,
  useExerciseProgress,
  useTranslateExercise,
} from '../../../api/training';
import { Button, Card, ErrorState, PageHeader, useToast } from '../../../components';
import { TimeChart } from '../../../components/body/TimeChart';
import { IconSparkle } from '../../../components/icons';
import { ExerciseThumb } from '../../../components/training';
import { formatDateWithYear, formatKg, formatNumber } from '../../../lib/format';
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
            <span className="h-2 w-4 rounded bg-accent" aria-hidden="true" /> 1RM estimé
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
  return (
    <Card title="Dernière performance" data-testid="exercise-last">
      {!last ? (
        <p className="text-sm text-muted">Jamais réalisé pour l’instant.</p>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted">{formatDateWithYear(last.date)}</p>
          <ol className="flex flex-col gap-1">
            {last.sets.map((s, i) => (
              <li key={i} className="flex justify-between tabular-nums">
                <span className="text-muted">{s.is_warmup ? 'Échauffement' : `Série ${i + 1}`}</span>
                <span className="font-medium">
                  {s.reps ?? '–'} × {s.weight_kg !== null ? formatKg(s.weight_kg) : 'poids du corps'}
                </span>
              </li>
            ))}
          </ol>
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
  const progress = useExerciseProgress(id);
  const last = useExerciseLast(id);
  const health = useHealth();
  const translate = useTranslateExercise();
  const toast = useToast();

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
  const canTranslate = ex.instructions_lang === 'en' && ex.instructions.length > 0 && health.data?.aiEnabled === true;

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

        <Card title="Consignes">
          {ex.instructions.length === 0 ? (
            <p className="text-sm text-muted">Aucune consigne.</p>
          ) : (
            <>
              {ex.instructions_lang === 'en' && !canTranslate && (
                <p className="mb-2 text-sm text-muted" data-testid="exercise-instructions-en">
                  Consignes d’origine en anglais : la traduction automatique nécessite la clé API Claude.
                </p>
              )}
              <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm leading-relaxed" lang={ex.instructions_lang}>
                {ex.instructions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
            </>
          )}
          {canTranslate && (
            <Button
              variant="secondary"
              block
              className="mt-3"
              icon={<IconSparkle size={20} />}
              loading={translate.isPending}
              data-testid="exercise-translate"
              onClick={() =>
                translate.mutate(ex.id, {
                  onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                })
              }
            >
              Traduire en français
            </Button>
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
