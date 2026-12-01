import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { Workout, WorkoutSet } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useDeleteWorkoutFromHistory, useExerciseMap, useWorkoutDetail } from '../../../api/training';
import { Button, Card, ConfirmSheet, ErrorState, PageHeader, useToast } from '../../../components';
import { ExerciseThumb } from '../../../components/training';
import { formatDateWithYear, formatDuration, formatKg, formatTime } from '../../../lib/format';
import { formatVolume } from './labels';
import { LoadingBlock } from './ui';

export interface ExerciseGroup {
  exercise_id: string;
  order: number;
  sets: WorkoutSet[];
}

/** Regroupe les séries par exercice (ordre de la séance) et calcule les totaux (séries faites hors échauffement). */
export function groupWorkout(w: Workout): { groups: ExerciseGroup[]; volume: number; sets: number; duration: number | null } {
  const byOrder = new Map<number, ExerciseGroup>();
  for (const s of w.sets) {
    const g = byOrder.get(s.exercise_order) ?? { exercise_id: s.exercise_id, order: s.exercise_order, sets: [] };
    g.sets.push(s);
    byOrder.set(s.exercise_order, g);
  }
  const groups = [...byOrder.values()].sort((a, b) => a.order - b.order);
  groups.forEach((g) => g.sets.sort((a, b) => a.set_index - b.set_index));
  const work = w.sets.filter((s) => s.done && !s.is_warmup);
  const volume = work.reduce((sum, s) => sum + (s.reps ?? 0) * (s.weight_kg ?? 0), 0);
  const duration = w.ended_at ? Math.max(0, (Date.parse(w.ended_at) - Date.parse(w.started_at)) / 1000) : null;
  return { groups, volume, sets: work.length, duration };
}

/** `/entrainement/historique/:id` : détail d'une séance terminée. */
export function HistoryDetailPage() {
  const { id } = useParams();
  const workout = useWorkoutDetail(id);
  const data = useMemo(() => (workout.data ? groupWorkout(workout.data) : null), [workout.data]);
  const map = useExerciseMap(data?.groups.map((g) => g.exercise_id) ?? []);
  const remove = useDeleteWorkoutFromHistory();
  const toast = useToast();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState(false);

  if (workout.isPending) {
    return (
      <>
        <PageHeader title="Séance" back />
        <LoadingBlock />
      </>
    );
  }
  if (workout.isError || !data) {
    return (
      <>
        <PageHeader title="Séance" back />
        <ErrorState error={workout.error} onRetry={() => void workout.refetch()} />
      </>
    );
  }
  const w = workout.data;

  return (
    <>
      <PageHeader title={w.name} subtitle={`${formatDateWithYear(w.started_at)} · ${formatTime(w.started_at)}`} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-xs text-muted">Durée</dt>
              <dd className="text-xl font-bold tabular-nums">{data.duration !== null ? formatDuration(data.duration) : '–'}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Volume</dt>
              <dd className="text-xl font-bold tabular-nums">{formatVolume(data.volume)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Séries</dt>
              <dd className="text-xl font-bold tabular-nums">{data.sets}</dd>
            </div>
          </dl>
          {w.notes && <p className="mt-3 whitespace-pre-line text-sm text-muted">{w.notes}</p>}
        </Card>

        {data.groups.map((g) => {
          const ex = map.get(g.exercise_id);
          const name = ex?.name ?? 'Exercice';
          let n = 0;
          return (
            <Card key={g.order} data-testid="history-exercise">
              <Link to={`/entrainement/exercices/${encodeURIComponent(g.exercise_id)}`} className="mb-2 flex min-h-[48px] items-center gap-3">
                <ExerciseThumb src={ex?.images[0]} name={name} size={40} />
                <span className="font-semibold">{name}</span>
              </Link>
              <ol className="flex flex-col gap-1">
                {g.sets.map((s) => {
                  if (!s.is_warmup) n += 1;
                  return (
                    <li key={s.id} className={`flex justify-between tabular-nums ${s.done ? '' : 'text-muted line-through'}`}>
                      <span className="text-muted">{s.is_warmup ? 'Échauffement' : `Série ${n}`}</span>
                      <span className="font-medium">
                        {s.reps ?? '–'} × {s.weight_kg !== null ? formatKg(s.weight_kg) : 'poids du corps'}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </Card>
          );
        })}

        <Button variant="danger" block onClick={() => setConfirm(true)} data-testid="history-delete">
          Supprimer la séance
        </Button>
      </div>
      <ConfirmSheet
        open={confirm}
        title="Supprimer cette séance ?"
        message="Les records et la progression seront recalculés."
        loading={remove.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          remove.mutate(w.id, {
            onSuccess: () => {
              setConfirm(false);
              toast.show('Séance supprimée.');
              navigate('/entrainement/historique', { replace: true });
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          })
        }
      />
    </>
  );
}
