import { errorMessage, isApiError } from '../../../api/client';
import { BottomSheet, Spinner } from '../../../components';
import { ExerciseThumb, labelOf, useExercise, useExerciseMeta } from '../../../components/training';
import type { ExerciseInfo } from '../../../lib/workoutStore';

interface ExerciseInfoSheetProps {
  exerciseId: string | null;
  /** Infos locales (affichées hors ligne). */
  local?: ExerciseInfo;
  onClose: () => void;
}

/** Fiche d'exercice : images en grand, muscles, consignes . */
export function ExerciseInfoSheet({ exerciseId, local, onClose }: ExerciseInfoSheetProps) {
  const q = useExercise(exerciseId);
  const meta = useExerciseMeta();

  const ex = q.data;
  const name = ex?.name ?? local?.name ?? 'Exercice';
  const images = ex?.images ?? local?.images ?? [];
  const muscles = ex?.primary_muscles ?? local?.primary_muscles ?? [];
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
            <>
            {ex.instructions_lang === 'en' && <p className="mb-2 text-xs text-muted">Consignes d’origine en anglais.</p>}
            <ol className="flex list-decimal flex-col gap-2 ps-5 text-[15px] leading-relaxed" lang={ex.instructions_lang}>
              {ex.instructions.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
            </>
          ) : (
            <p className="text-sm text-muted">Aucune consigne pour cet exercice.</p>
          )}
        </section>
      </div>
    </BottomSheet>
  );
}
