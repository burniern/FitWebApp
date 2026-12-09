import { useTranslation } from 'react-i18next';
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
  const { t, i18n } = useTranslation(['training', 'common']);
  const q = useExercise(exerciseId);
  const meta = useExerciseMeta();

  const ex = q.data;
  const name = ex?.name ?? local?.name ?? t('exercise');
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
                alt={t('info.imageAlt', { name, n: i + 1 })}
                className="aspect-[4/3] w-[85%] shrink-0 snap-center rounded-xl bg-surface2 object-cover"
              />
            ))}
          </div>
        ) : (
          <ExerciseThumb name={name} size={96} />
        )}
        {muscles.length > 0 && (
          <p className="text-sm text-muted">
            {t('info.primary')} <span className="text-text">{muscles.map((m) => labelOf(meta.data?.muscles, m)).join(', ')}</span>
            {ex?.secondary_muscles.length ? (
              <>
                <br />
                {t('info.secondary')} {ex.secondary_muscles.map((m) => labelOf(meta.data?.muscles, m)).join(', ')}
              </>
            ) : null}
          </p>
        )}
        <section>
          <h3 className="mb-2 font-semibold">{t('info.instructions')}</h3>
          {q.isLoading ? (
            <Spinner />
          ) : q.isError ? (
            <p className="text-sm text-muted">{offline ? t('info.offline') : errorMessage(q.error)}</p>
          ) : ex && ex.instructions.length > 0 ? (
            <>
            {ex.instructions_lang === 'en' && i18n.language !== 'en' && <p className="mb-2 text-xs text-muted">{t('info.english')}</p>}
            <ol className="flex list-decimal flex-col gap-2 ps-5 text-[15px] leading-relaxed" lang={ex.instructions_lang}>
              {ex.instructions.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ol>
            </>
          ) : (
            <p className="text-sm text-muted">{t('info.none')}</p>

          )}
        </section>
        {ex?.safety && ex.safety.length > 0 && (
          <section className="rounded-xl border border-carbs/50 bg-carbs/10 p-3" data-testid="exercise-safety">
            <h3 className="mb-2 font-semibold">{t('info.safety')}</h3>
            <ul className="flex list-disc flex-col gap-1.5 ps-5 text-[15px] leading-relaxed">
              {ex.safety.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </BottomSheet>
  );
}
