import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import type { ExerciseSummary } from '@shared/types';
import { errorMessage, isApiError } from '../../api/client';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Spinner } from '../Spinner';
import { ExerciseThumb } from './ExerciseThumb';
import { labelOf, useExerciseMeta, useExerciseSearch } from './exerciseQueries';

export interface ExercisePickerProps {
  open: boolean;
  onClose: () => void;
  onSelect: (exercise: ExerciseSummary) => void;
  title?: string;
}

const selectClass =
  'min-h-touch w-full min-w-0 rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none';

/**
 * Sélecteur d'exercice (feuille basse) : recherche (debounce 300 ms), filtres muscle / matériel,
 * résultats avec vignette, nom et muscles principaux en français.
 */
export function ExercisePicker({ open, onClose, onSelect, title }: ExercisePickerProps): JSX.Element {
  const { t } = useTranslation(['training', 'common']);
  const [q, setQ] = useState('');
  const [muscle, setMuscle] = useState('');
  const [equipment, setEquipment] = useState('');
  const debouncedQ = useDebouncedValue(q, 300);
  const meta = useExerciseMeta();
  const results = useExerciseSearch({ q: debouncedQ, muscle, equipment }, open);

  useEffect(() => {
    if (!open) {
      setQ('');
      setMuscle('');
      setEquipment('');
    }
  }, [open]);

  const list = results.data ?? [];
  const offline = isApiError(results.error) && results.error.code === 'NETWORK';

  return (
    <BottomSheet open={open} onClose={onClose} title={title ?? t('picker.title')} className="h-[90%]">
      <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-2 bg-surface px-4 pb-3">
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder={t('picker.search')}
          aria-label={t('picker.searchAria')}
          data-testid="picker-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
        />
        <div className="grid grid-cols-2 gap-2">
          <select aria-label={t('picker.muscleFilter')} className={selectClass} value={muscle} onChange={(e) => setMuscle(e.target.value)}>
            <option value="">{t('picker.allMuscles')}</option>
            {meta.data?.muscles.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          <select
            aria-label={t('picker.equipmentFilter')}
            className={selectClass}
            value={equipment}
            onChange={(e) => setEquipment(e.target.value)}
          >
            <option value="">{t('picker.allEquipment')}</option>
            {meta.data?.equipment.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {results.isLoading ? (
        <div className="flex justify-center py-10">
          <Spinner />
        </div>
      ) : results.isError && list.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-10 text-center">
          <p className="text-muted">
            {offline ? t('picker.offline') : errorMessage(results.error)}
          </p>
          <Button variant="secondary" onClick={() => void results.refetch()}>
            {t('common:actions.retry')}
          </Button>
        </div>
      ) : list.length === 0 ? (
        <p className="py-10 text-center text-muted">{t('picker.none')}</p>
      ) : (
        <ul className="flex flex-col gap-1" aria-busy={results.isFetching || undefined}>
          {list.map((ex) => (
            <li key={ex.id}>
              <button
                type="button"
                data-testid="picker-result"
                onClick={() => {
                  onSelect(ex);
                  onClose();
                }}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-xl px-2 py-2 text-start active:bg-surface2"
              >
                <ExerciseThumb src={ex.images[0]} name={ex.name} size={52} />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{ex.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {ex.primary_muscles.map((m) => labelOf(meta.data?.muscles, m)).join(', ') || '—'}
                    {ex.equipment ? ` · ${labelOf(meta.data?.equipment, ex.equipment)}` : ''}
                  </span>
                </span>
                {ex.custom && <span className="shrink-0 rounded-md bg-surface2 px-2 py-0.5 text-xs text-muted">{t('picker.custom')}</span>}
              </button>
            </li>
          ))}
          {results.hasNextPage && (
            <li className="pt-2">
              <Button
                variant="secondary"
                block
                loading={results.isFetchingNextPage}
                onClick={() => void results.fetchNextPage()}
              >
                {t('picker.more')}
              </Button>
            </li>
          )}
        </ul>
      )}
    </BottomSheet>
  );
}
