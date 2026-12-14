import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { EntryOrigin, Food } from '@shared/types';
import { SEARCH_MIN_CHARS, useFavoriteFoods, useFoodSearch, useRecentFoods } from '../../api/foods';
import { Button, EmptyState, ErrorState, Input, SegmentedControl, Spinner } from '../../components';
import { useDishes } from '../../api/nutritionPlus';
import { IconCloudOff } from '../../components/icons';
import { FoodRow, IconSearch, QuantitySheet } from '../../components/food';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { originForFood, toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

export const SEARCH_DEBOUNCE_MS = 400;

interface SearchTabProps {
  ctx: AddContext;
  onManual: (name: string) => void;
  /** Recherche préremplie (saisie vocale). */
  initialQuery?: string;
  /** Quantité proposée dans la feuille (g), si dictée. */
  initialQuantity?: number;
}

export function SearchTab({ ctx, onManual, initialQuery = '', initialQuantity }: SearchTabProps) {
  const { t } = useTranslation('journal');
  const [text, setText] = useState(initialQuery);
  const [scope, setScope] = useState<'all' | 'dishes'>('all');
  const debounced = useDebouncedValue(text.trim(), SEARCH_DEBOUNCE_MS);
  const dishesMode = scope === 'dishes';
  const active = dishesMode || debounced.length >= SEARCH_MIN_CHARS;
  const foods = useFoodSearch(active && !dishesMode ? debounced : '');
  // « Restaurant / plats » : plats composés (Ciqual, base suisse) ; liste dès l'ouverture, filtrée par la saisie.
  const dishes = useDishes(debounced.length >= SEARCH_MIN_CHARS ? debounced : '', dishesMode);
  const search = dishesMode ? dishes : foods;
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
        placeholder={t('search.placeholder')}
        aria-label={t('search.label')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        suffix={search.isFetching && active ? <Spinner size={18} /> : <IconSearch size={20} />}
        data-testid="food-search-input"
      />
      <SegmentedControl
        ariaLabel={t('search.scopeLabel')}
        options={[
          { value: 'all', label: t('search.scopeAll') },
          { value: 'dishes', label: t('search.scopeDishes') },
        ]}
        value={scope}
        onChange={setScope}
        testIdPrefix="search-scope"
        size="sm"
        kind="radio"
      />
      {dishesMode && <p className="px-1 text-sm text-muted">{t('search.dishesHint')}</p>}

      {!active ? (
        <>
          {text.trim().length > 0 && (
            <p className="px-1 text-sm text-muted">{t('search.minChars', { count: SEARCH_MIN_CHARS })}</p>
          )}
          <SuggestionLists onPick={pick} />
        </>
      ) : search.isError && !search.data ? (
        <ErrorState error={search.error} onRetry={() => void search.refetch()} title={t('search.error')} />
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
              {t('search.offline')}
            </p>
          )}
          {search.data.items.length === 0 ? (
            <EmptyState
              title={dishesMode && !debounced ? t('search.noDishes') : t('search.noResults', { query: debounced })}
              description={t('search.noResultsHint')}
              action={
                <Button variant="secondary" block onClick={() => onManual(debounced)}>
                  {t('search.manual')}
                </Button>
              }
            />
          ) : (
            <ul className="-mx-3 lg:grid lg:grid-cols-2 lg:gap-x-2" aria-label={t('search.results')}>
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
        initialQuantity={initialQuantity}
        onClose={() => setSelected(null)}
        onAdded={(entry) => ctx.done(t('add.added', { name: entry.name, into: toMealLabel(ctx.meal) }))}
      />
    </div>
  );
}

function SuggestionLists({ onPick }: { onPick: (via: 'search' | 'favorite') => (food: Food) => void }) {
  const { t } = useTranslation('journal');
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
        title={t('search.emptyTitle')}
        description={t('search.emptyText')}
      />
    );
  }
  return (
    <>
      {favItems.length > 0 && (
        <section aria-labelledby="fav-title">
          <h2 id="fav-title" className="mb-1 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
            {t('search.favorites')}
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
            {t('search.recent')}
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
