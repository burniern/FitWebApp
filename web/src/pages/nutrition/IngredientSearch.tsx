import { useState } from 'react';
import type { Food } from '@shared/types';
import { errorMessage } from '../../api/client';
import { SEARCH_MIN_CHARS, useFoodSearch } from '../../api/foods';
import { Input, Spinner } from '../../components';
import { IconPlus } from '../../components/icons';
import { formatNumber } from '../../lib/format';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** Recherche d'aliments pour composer une recette (debounce 400 ms). */
export function IngredientSearch({ onPick }: { onPick: (food: Food) => void }) {
  const [q, setQ] = useState('');
  const debounced = useDebouncedValue(q.trim(), 400);
  const enabled = debounced.length >= SEARCH_MIN_CHARS;
  // Même requête (et même cache) que la recherche de la page d'ajout au journal.
  const search = useFoodSearch(enabled ? debounced : '');

  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        label="Ajouter un ingrédient"
        placeholder="Rechercher un aliment…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
        enterKeyHint="search"
        data-testid="recipe-ingredient-search"
        suffix={search.isFetching && enabled ? <Spinner size={18} /> : undefined}
      />
      {enabled && search.isError && <p className="text-sm text-danger">{errorMessage(search.error)}</p>}
      {enabled && search.data && (
        <>
          {search.data.offline && (
            <p className="text-xs text-muted">Open Food Facts injoignable : résultats locaux uniquement.</p>
          )}
          {search.data.items.length === 0 ? (
            <p className="py-2 text-sm text-muted">Aucun aliment trouvé pour « {debounced} ».</p>
          ) : (
            <ul className="max-h-80 divide-y divide-border/60 overflow-y-auto rounded-xl border border-border/60 bg-surface2">
              {search.data.items.map((food) => (
                <li key={food.id}>
                  <button
                    type="button"
                    data-testid="recipe-ingredient-result"
                    onClick={() => {
                      onPick(food);
                      setQ('');
                    }}
                    className="flex min-h-[56px] w-full items-center gap-3 px-3 py-2 text-left active:bg-border"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{food.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {food.brand ? `${food.brand} · ` : ''}
                        {formatNumber(food.kcal, 0)} kcal / 100 g
                      </span>
                    </span>
                    <IconPlus size={20} className="shrink-0 text-accent" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
