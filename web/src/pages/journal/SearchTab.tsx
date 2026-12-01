import { useState } from 'react';
import type { EntryOrigin, Food } from '@shared/types';
import { SEARCH_MIN_CHARS, useFavoriteFoods, useFoodSearch, useRecentFoods } from '../../api/foods';
import { Button, EmptyState, ErrorState, Input, Spinner } from '../../components';
import { IconCloudOff } from '../../components/icons';
import { FoodRow, IconSearch, QuantitySheet } from '../../components/food';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { originForFood, toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

export const SEARCH_DEBOUNCE_MS = 400;

interface SearchTabProps {
  ctx: AddContext;
  onManual: (name: string) => void;
}

export function SearchTab({ ctx, onManual }: SearchTabProps) {
  const [text, setText] = useState('');
  const debounced = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const active = debounced.length >= SEARCH_MIN_CHARS;
  const search = useFoodSearch(active ? debounced : '');
  const [selected, setSelected] = useState<{ food: Food; origin: EntryOrigin } | null>(null);

  const pick = (via: 'search' | 'favorite') => (food: Food) => setSelected({ food, origin: originForFood(food, via) });

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoFocus
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        placeholder="Rechercher un aliment, une marque…"
        aria-label="Rechercher un aliment"
        value={text}
        onChange={(e) => setText(e.target.value)}
        suffix={search.isFetching && active ? <Spinner size={18} /> : <IconSearch size={20} />}
        data-testid="food-search-input"
      />

      {!active ? (
        <>
          {text.trim().length > 0 && (
            <p className="px-1 text-sm text-muted">Tapez au moins {SEARCH_MIN_CHARS} caractères.</p>
          )}
          <SuggestionLists onPick={pick} />
        </>
      ) : search.isError && !search.data ? (
        <ErrorState error={search.error} onRetry={() => void search.refetch()} title="Recherche impossible" />
      ) : !search.data ? (
        <div className="flex justify-center py-10 text-accent">
          <Spinner size={32} />
        </div>
      ) : (
        <>
          {search.data.offline && (
            <p
              role="status"
              data-testid="search-offline"
              className="flex items-center gap-2 rounded-xl border border-carbs/30 bg-carbs/10 px-3 py-2 text-sm text-carbs"
            >
              <IconCloudOff size={16} className="shrink-0" />
              Open Food Facts indisponible, résultats locaux uniquement
            </p>
          )}
          {search.data.items.length === 0 ? (
            <EmptyState
              title={`Aucun résultat pour « ${debounced} »`}
              description="Vérifiez l’orthographe, essayez un terme plus général, scannez le code-barres ou saisissez l’aliment."
              action={
                <Button variant="secondary" block onClick={() => onManual(debounced)}>
                  Saisir manuellement
                </Button>
              }
            />
          ) : (
            <ul className="-mx-3" aria-label="Résultats">
              {search.data.items.map((f) => (
                <FoodRow key={f.id} food={f} onSelect={pick('search')} />
              ))}
            </ul>
          )}
        </>
      )}

      <QuantitySheet
        food={selected?.food ?? null}
        date={ctx.date}
        meal={ctx.meal}
        origin={selected?.origin ?? 'search'}
        onClose={() => setSelected(null)}
        onAdded={(entry) => ctx.done(`« ${entry.name} » ajouté ${toMealLabel(ctx.meal)}.`)}
      />
    </div>
  );
}

function SuggestionLists({ onPick }: { onPick: (via: 'search' | 'favorite') => (food: Food) => void }) {
  const recent = useRecentFoods();
  const favorites = useFavoriteFoods();
  const loading = recent.isPending || favorites.isPending;
  const recentItems = recent.data ?? [];
  const favItems = favorites.data ?? [];

  if (loading) {
    return (
      <div className="flex justify-center py-10 text-accent">
        <Spinner size={32} />
      </div>
    );
  }
  if (recent.isError && favorites.isError) {
    return <ErrorState error={recent.error} onRetry={() => void Promise.all([recent.refetch(), favorites.refetch()])} />;
  }
  if (recentItems.length === 0 && favItems.length === 0) {
    return (
      <EmptyState
        icon={<IconSearch />}
        title="Recherchez un aliment"
        description="Base suisse des valeurs nutritives, Open Food Facts, vos aliments et recettes. Vos aliments récents et favoris apparaîtront ici."
      />
    );
  }
  return (
    <>
      {favItems.length > 0 && (
        <section aria-labelledby="fav-title">
          <h2 id="fav-title" className="mb-1 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
            Favoris
          </h2>
          <ul className="-mx-3">
            {favItems.map((f) => (
              <FoodRow key={f.id} food={f} onSelect={onPick('favorite')} />
            ))}
          </ul>
        </section>
      )}
      {recentItems.length > 0 && (
        <section aria-labelledby="recent-title">
          <h2 id="recent-title" className="mb-1 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
            Récents
          </h2>
          <ul className="-mx-3">
            {recentItems.map((f) => (
              <FoodRow key={f.id} food={f} onSelect={onPick('search')} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
