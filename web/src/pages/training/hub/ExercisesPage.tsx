import { useState } from 'react';
import { Link } from 'react-router-dom';
import { isApiError } from '../../../api/client';
import { metaLabel, useExerciseMeta, useExerciseSearch } from '../../../api/training';
import { Button, EmptyState, ErrorState, PageHeader } from '../../../components';
import { IconChevronRight, IconPlus, IconTraining } from '../../../components/icons';
import { ExerciseThumb } from '../../../components/training';
import { useDebouncedValue } from '../../../lib/useDebouncedValue';
import { Badge, LinkButton, LoadingBlock } from './ui';

const SELECT =
  'min-h-touch w-full min-w-0 text-ellipsis rounded-xl border border-border bg-surface2 ps-2 pe-1 text-base text-text focus:border-accent focus:outline-none';

/** `/entrainement/exercices` : bibliothèque (recherche, filtres, « Charger plus »). */
export function ExercisesPage() {
  const [q, setQ] = useState('');
  const [muscle, setMuscle] = useState('');
  const [equipment, setEquipment] = useState('');
  const [category, setCategory] = useState('');
  const debouncedQ = useDebouncedValue(q, 300);
  const meta = useExerciseMeta();
  const search = useExerciseSearch({ q: debouncedQ, muscle, equipment, category });
  const items = search.data?.pages.flat() ?? [];
  const offline = isApiError(search.error) && search.error.code === 'NETWORK';

  return (
    <>
      <PageHeader
        title="Exercices"
        back
        action={
          <Link
            to="/entrainement/exercices/nouveau"
            aria-label="Créer un exercice"
            data-testid="exercise-new"
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-accent active:bg-surface2"
          >
            <IconPlus />
          </Link>
        }
      />
      <div className="flex flex-col gap-3 pb-4">
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="Rechercher (ex. développé couché)"
          aria-label="Rechercher un exercice"
          data-testid="exercise-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
        />
        <div className="grid grid-cols-3 gap-2">
          <select aria-label="Filtrer par muscle" className={SELECT} value={muscle} onChange={(e) => setMuscle(e.target.value)} data-testid="exercise-filter-muscle">
            <option value="">Muscles</option>
            {meta.data?.muscles.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          <select aria-label="Filtrer par matériel" className={SELECT} value={equipment} onChange={(e) => setEquipment(e.target.value)} data-testid="exercise-filter-equipment">
            <option value="">Matériel</option>
            {meta.data?.equipment.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
          <select aria-label="Filtrer par catégorie" className={SELECT} value={category} onChange={(e) => setCategory(e.target.value)} data-testid="exercise-filter-category">
            <option value="">Catégorie</option>
            {meta.data?.categories.map((m) => (
              <option key={m.key} value={m.key}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        {search.isPending ? (
          <LoadingBlock />
        ) : search.isError && items.length === 0 ? (
          offline ? (
            <EmptyState title="Hors ligne" description="La bibliothèque d’exercices n’est pas disponible sans connexion." />
          ) : (
            <ErrorState error={search.error} onRetry={() => void search.refetch()} />
          )
        ) : items.length === 0 ? (
          <EmptyState
            icon={<IconTraining />}
            title="Aucun exercice trouvé"
            description="Modifiez la recherche ou les filtres, ou créez votre propre exercice."
            action={
              <LinkButton to="/entrainement/exercices/nouveau" className="w-full">
                Créer un exercice
              </LinkButton>
            }
          />
        ) : (
          <>
            <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
              {items.map((ex) => (
                <li key={ex.id}>
                  <Link
                    to={`/entrainement/exercices/${encodeURIComponent(ex.id)}`}
                    data-testid="exercise-item"
                    className="flex min-h-[64px] items-center gap-3 px-3 py-2 active:bg-surface2"
                  >
                    <ExerciseThumb src={ex.images[0]} name={ex.name} size={52} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{ex.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {ex.primary_muscles.map((m) => metaLabel(meta.data?.muscles, m)).join(', ') || '—'}
                        {ex.equipment ? ` · ${metaLabel(meta.data?.equipment, ex.equipment)}` : ''}
                      </span>
                    </span>
                    {ex.custom && <Badge>Perso</Badge>}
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
                Charger plus
              </Button>
            )}
          </>
        )}
      </div>
    </>
  );
}
