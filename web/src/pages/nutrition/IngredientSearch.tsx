import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Food } from '@shared/types';
import { errorMessage } from '../../api/client';
import { SEARCH_MIN_CHARS, useFoodSearch } from '../../api/foods';
import { Input, Spinner } from '../../components';
import { IconPlus } from '../../components/icons';
import { formatKcal } from '../../lib/format';
import { useDebouncedValue } from '../../lib/useDebouncedValue';

/** Recherche d'aliments pour composer une recette (debounce 400 ms). */
export function IngredientSearch({ onPick }: { onPick: (food: Food) => void }) {
  const { t } = useTranslation('journal');
  const [q, setQ] = useState('');
  const debounced = useDebouncedValue(q.trim(), 400);
  const enabled = debounced.length >= SEARCH_MIN_CHARS;
  // Même requête (et même cache) que la recherche de la page d'ajout au journal.
  const search = useFoodSearch(enabled ? debounced : '');

  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        label={t('recipes.search.label')}
        placeholder={t('recipes.search.placeholder')}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
        enterKeyHint="search"
        data-testid="recipe-ingredient-search"
        suffix={search.isFetching && enabled ? <Spinner size={18} /> : undefined}
      />
      {enabled && search.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(search.error)}
        </p>
      )}
      {enabled && search.data && (
        <>
          {search.data.offline && <p className="text-sm text-muted">{t('recipes.search.offline')}</p>}
          {search.data.items.length === 0 ? (
            <p className="py-2 text-sm text-muted">{t('recipes.search.noResults', { query: debounced })}</p>
          ) : (
            <ul className="max-h-80 divide-y divide-divider overflow-y-auto rounded-xl border border-divider bg-surface2">
              {search.data.items.map((food) => (
                <li key={food.id}>
                  <button
                    type="button"
                    data-testid="recipe-ingredient-result"
                    onClick={() => {
                      onPick(food);
                      setQ('');
                    }}
                    className="flex min-h-touch-lg w-full items-center gap-3 px-3 py-2 text-start hover:bg-border/40 active:bg-border"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium">{food.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {food.brand ? `${food.brand} · ` : ''}
                        {t('food.per100', { kcal: formatKcal(food.kcal) })}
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
