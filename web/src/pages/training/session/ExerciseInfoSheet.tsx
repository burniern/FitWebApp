import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Exercise } from '@shared/types';
import { api, errorMessage, isApiError } from '../../../api/client';
import { useHealth } from '../../../api/hooks';
import { BottomSheet, Button, Spinner } from '../../../components';
import { exerciseKeys, ExerciseThumb, labelOf, useExercise, useExerciseMeta } from '../../../components/training';
import type { ExerciseInfo } from '../../../lib/workoutStore';

interface ExerciseInfoSheetProps {
  exerciseId: string | null;
  /** Infos locales (affichées hors ligne). */
  local?: ExerciseInfo;
  onClose: () => void;
}

/** Fiche d'exercice : images en grand, muscles, consignes (traduction IA à la demande). */
export function ExerciseInfoSheet({ exerciseId, local, onClose }: ExerciseInfoSheetProps) {
  const q = useExercise(exerciseId);
  const meta = useExerciseMeta();
  const health = useHealth();
  const qc = useQueryClient();
  const translate = useMutation({
    mutationFn: (id: string) => api<Exercise>('POST', `/api/exercises/${encodeURIComponent(id)}/translate`),
    onSuccess: (ex) => qc.setQueryData(exerciseKeys.detail(ex.id), ex),
  });

  const ex = q.data;
  const name = ex?.name ?? local?.name ?? 'Exercice';
  const images = ex?.images ?? local?.images ?? [];
  const muscles = ex?.primary_muscles ?? local?.primary_muscles ?? [];
  const canTranslate = !!ex && ex.instructions_lang === 'en' && ex.instructions.length > 0 && health.data?.aiEnabled === true;
  const offline = isApiError(q.error) && q.error.code === 'NETWORK';

  return (
    <BottomSheet open={exerciseId !== null} onClose={onClose} title={name}>
      <div className="flex flex-col gap-4" data-testid="exercise-info">
        {images.length > 0 ? (
          <div className="-mx-4 flex snap-x snap-mandatory gap-2 overflow-x-auto px-4">
            {images.map((src, i) => (
              <img
                key={src}
                src={src}
                alt={`${name} — position ${i + 1}`}
                className="aspect-[4/3] w-[85%] shrink-0 snap-center rounded-xl bg-surface2 object-cover"
              />
            ))}
          </div>
        ) : (
          <ExerciseThumb name={name} size={96} />
        )}
        {muscles.length > 0 && (
          <p className="text-sm text-muted">
            Muscles principaux : <span className="text-text">{muscles.map((m) => labelOf(meta.data?.muscles, m)).join(', ')}</span>
            {ex?.secondary_muscles.length ? (
              <>
                <br />
                Secondaires : {ex.secondary_muscles.map((m) => labelOf(meta.data?.muscles, m)).join(', ')}
              </>
            ) : null}
          </p>
        )}
        <section>
          <h3 className="mb-2 font-semibold">Consignes</h3>
          {q.isLoading ? (
            <Spinner />
          ) : q.isError ? (
            <p className="text-sm text-muted">{offline ? 'Consignes indisponibles hors ligne.' : errorMessage(q.error)}</p>
          ) : ex && ex.instructions.length > 0 ? (
            <ol className="flex list-decimal flex-col gap-2 pl-5 text-[15px] leading-relaxed" lang={ex.instructions_lang}>
              {ex.instructions.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted">Aucune consigne pour cet exercice.</p>
          )}
        </section>
        {canTranslate && (
          <div className="flex flex-col gap-2">
            {ex.instructions_lang === 'en' && <p className="text-xs text-muted">Consignes disponibles en anglais uniquement.</p>}
            <Button variant="secondary" loading={translate.isPending} onClick={() => translate.mutate(ex.id)} data-testid="translate-exercise">
              Traduire en français
            </Button>
            {translate.isError && (
              <p role="alert" className="text-sm text-danger">
                {errorMessage(translate.error)}
              </p>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
