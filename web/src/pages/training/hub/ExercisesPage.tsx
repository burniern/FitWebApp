import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../../api/client';
import { metaLabel, useExerciseMeta, useExerciseSearch } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader, useWideLayout } from '../../../components';
import { IconChevronRight, IconPlus, IconTraining } from '../../../components/icons';
import { ExerciseThumb } from '../../../components/training';
import { useDebouncedValue } from '../../../lib/useDebouncedValue';
import { Badge, LinkButton, LoadingBlock } from './ui';

const SELECT =
  'min-h-touch w-full min-w-0 text-ellipsis rounded-xl border border-border bg-surface2 ps-2 pe-1 text-base text-text focus:border-accent focus:outline-none';

/** `/entrainement/exercices` : bibliothèque (recherche, filtres, « Charger plus ») ; grille sur tablette et PC. */
export function ExercisesPage() {
  const { t } = useTranslation(['training', 'common']);
  const [params] = useSearchParams();
  // Saisie vocale (phase 22) : recherche préremplie par `?q=`.
  const [q, setQ] = useState(() => (params.get('q') ?? '').slice(0, 80));
  const [muscle, setMuscle] = useState('');
  const [equipment, setEquipment] = useState('');
  const [category, setCategory] = useState('');
  const debouncedQ = useDebouncedValue(q, 300);
  const meta = useExerciseMeta();
  const search = useExerciseSearch({ q: debouncedQ, muscle, equipment, category });
  const items = search.data?.pages.flat() ?? [];
  const offline = isApiError(search.error) && search.error.code === 'NETWORK';
  useWideLayout();

  return (
    <>
      <PageHeader
        title={t('exercises.title')}
        back
        action={
          <Link
            to="/entrainement/exercices/nouveau"
            aria-label={t('exercises.create')}
            data-testid="exercise-new"
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-accent active:bg-surface2"
          >
            <IconPlus />
          </Link>
        }
      />
      <div className="flex flex-col gap-3 pb-4">
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <input
            type="search"
            inputMode="search"
            enterKeyHint="search"
            autoComplete="off"
            placeholder={t('exercises.searchPlaceholder')}
            aria-label={t('exercises.searchAria')}
            data-testid="exercise-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
          />
          <div className="grid grid-cols-1 gap-2 min-[400px]:grid-cols-3">
            <select aria-label={t('exercises.filterMuscle')} className={SELECT} value={muscle} onChange={(e) => setMuscle(e.target.value)} data-testid="exercise-filter-muscle">
              <option value="">{t('exercises.allMuscles')}</option>
              {meta.data?.muscles.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('exercises.filterEquipment')}
              className={SELECT}
              value={equipment}
              onChange={(e) => setEquipment(e.target.value)}
              data-testid="exercise-filter-equipment"
            >
              <option value="">{t('exercises.allEquipment')}</option>
              {meta.data?.equipment.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('exercises.filterCategory')}
              className={SELECT}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              data-testid="exercise-filter-category"
            >
              <option value="">{t('exercises.allCategories')}</option>
              {meta.data?.categories.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {search.isPending ? (
          <LoadingBlock />
        ) : search.isError && items.length === 0 ? (
          offline ? (
            <EmptyState title={t('exercises.offlineTitle')} description={t('exercises.offlineText')} />
          ) : (
            <ErrorState error={search.error} onRetry={() => void search.refetch()} />
          )
        ) : items.length === 0 ? (
          <EmptyState
            icon={<IconTraining />}
            title={t('exercises.noneTitle')}
            description={t('exercises.noneText')}
            action={
              <LinkButton to="/entrainement/exercices/nouveau" className="w-full">
                {t('exercises.create')}
              </LinkButton>
            }
          />
        ) : (
          <>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((ex) => (
                <li key={ex.id} className="min-w-0">
                  <Link
                    to={`/entrainement/exercices/${encodeURIComponent(ex.id)}`}
                    data-testid="exercise-item"
                    className="flex h-full min-h-[72px] items-center gap-3 rounded-2xl border border-divider bg-surface px-3 py-2 active:bg-surface2"
                  >
                    <ExerciseThumb src={ex.images[0]} name={ex.name} size={52} />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium leading-tight">{ex.name}</span>
                      <span className="block text-sm text-muted">
                        {ex.primary_muscles.map((m) => metaLabel(meta.data?.muscles, m)).join(', ') || '—'}
                        {ex.equipment ? ` · ${metaLabel(meta.data?.equipment, ex.equipment)}` : ''}
                      </span>
                    </span>
                    {ex.custom && <Badge>{t('custom')}</Badge>}
                    <IconChevronRight size={20} className="shrink-0 text-muted" />
                  </Link>
                </li>
              ))}
            </ul>
            {search.hasNextPage && (
              <Button
                variant="secondary"
                block
                loading={search.isFetchingNextPage}
                onClick={() => void search.fetchNextPage()}
                data-testid="exercise-load-more"
              >
                {t('loadMore')}
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
