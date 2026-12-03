import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MealFavorite, Recipe } from '@shared/types';
import { useLogMealFavorite, useMealFavorites } from '../../api/diary';
import { useFood } from '../../api/foods';
import { useRecipes } from '../../api/recipes';
import { errorMessage } from '../../api/client';
import { Button, EmptyState, ErrorState, Spinner, useToast } from '../../components';
import { IconChevronRight } from '../../components/icons';
import { IconStar, MacroLine, QuantitySheet } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatKcal, formatMass, formatNumber } from '../../lib/format';
import { toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

export function FavoritesTab({ ctx }: { ctx: AddContext }) {
  const { t } = useTranslation('journal');
  const favorites = useMealFavorites();
  const recipes = useRecipes();
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const closeRecipe = useCallback(() => setRecipe(null), []);

  if (favorites.isPending || recipes.isPending) {
    return (
      <div className="flex justify-center py-10 text-accent">
        <Spinner size={32} />
      </div>
    );
  }

  const favItems = favorites.data ?? [];
  const recipeItems = recipes.data ?? [];

  if (!favorites.isError && !recipes.isError && favItems.length === 0 && recipeItems.length === 0) {
    return (
      <EmptyState
        icon={<IconStar />}
        title={t('favorites.emptyTitle')}
        description={t('favorites.emptyText')}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="meal-fav-title">
        <h2 id="meal-fav-title" className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
          {t('favorites.meals')}
        </h2>
        {favorites.isError ? (
          <ErrorState error={favorites.error} onRetry={() => void favorites.refetch()} />
        ) : favItems.length === 0 ? (
          <p className="px-1 text-sm text-muted">{t('favorites.noMeals')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {favItems.map((f) => (
              <MealFavoriteRow key={f.id} favorite={f} ctx={ctx} />
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="recipes-title">
        <h2 id="recipes-title" className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
          {t('favorites.recipes')}
        </h2>
        {recipes.isError ? (
          <ErrorState error={recipes.error} onRetry={() => void recipes.refetch()} />
        ) : recipeItems.length === 0 ? (
          <p className="px-1 text-sm text-muted">{t('favorites.noRecipes')}</p>
        ) : (
          <ul className="-mx-3">
            {recipeItems.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setRecipe(r)}
                  data-testid="recipe-row"
                  className="flex min-h-touch-lg w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-surface2 active:bg-surface2"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{r.name}</span>
                    <span className="text-sm text-muted">
                      {t('favorites.recipeLine', { count: r.servings, servings: formatNumber(r.servings, 1), kcal: formatKcal(r.per_serving.kcal) })}
                    </span>
                  </span>
                  <IconChevronRight className="shrink-0 text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <RecipeQuantity recipe={recipe} ctx={ctx} onClose={closeRecipe} />
    </div>
  );
}

function MealFavoriteRow({ favorite, ctx }: { favorite: MealFavorite; ctx: AddContext }) {
  const { t } = useTranslation('journal');
  const [open, setOpen] = useState(false);
  const log = useLogMealFavorite();
  const n = favorite.items.length;
  return (
    <li className="rounded-2xl border border-divider bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="meal-favorite-row"
        className="flex min-h-touch-lg w-full items-center gap-3 rounded-2xl px-4 py-2 text-start hover:bg-surface2"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{favorite.name}</span>
          <span className="text-sm text-muted">
            {t('favorites.mealLine', { count: n, kcal: formatKcal(favorite.totals.kcal) })}
          </span>
        </span>
        <IconChevronRight className={cn('shrink-0 text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-divider px-4 pb-4 pt-2">
          <ul className="text-sm">
            {favorite.items.map((it, i) => (
              <li key={i} className="flex justify-between gap-2 py-1">
                <span className="truncate">{it.name}</span>
                <span className="shrink-0 tabular-nums text-muted">{formatMass(it.quantity_g)}</span>
              </li>
            ))}
          </ul>
          <MacroLine
            protein={favorite.totals.protein_g}
            carbs={favorite.totals.carbs_g}
            fat={favorite.totals.fat_g}
            className="text-muted"
          />
          {log.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(log.error)}
            </p>
          )}
          <Button
            block
            loading={log.isPending}
            data-testid="meal-favorite-log"
            onClick={() =>
              log.mutate(
                { id: favorite.id, date: ctx.date, meal: ctx.meal },
                { onSuccess: () => ctx.done(t('add.added', { name: favorite.name, into: toMealLabel(ctx.meal) })) },
              )
            }
          >
            {t('food.addTo', { meal: toMealLabel(ctx.meal) })}
          </Button>
        </div>
      )}
    </li>
  );
}

/** Charge l'aliment associé à la recette puis ouvre l'écran de quantité (raccourci « 1 portion »). */
function RecipeQuantity({ recipe, ctx, onClose }: { recipe: Recipe | null; ctx: AddContext; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const food = useFood(recipe?.food_id ?? null);
  const failed = recipe !== null && food.isError;
  useEffect(() => {
    if (failed) {
      toast.show(errorMessage(food.error), { variant: 'error' });
      onClose();
    }
  }, [failed, food.error, toast, onClose]);
  return (
    <>
      {recipe && food.isPending && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 text-accent" role="status">
          <Spinner size={36} label={t('favorites.loadingRecipe')} />
        </div>
      )}
      <QuantitySheet
        food={recipe && food.data ? food.data : null}
        date={ctx.date}
        meal={ctx.meal}
        origin="recipe"
        initialQuantity={recipe?.per_serving.quantity_g}
        onClose={onClose}
        onAdded={(entry) => ctx.done(t('add.added', { name: entry.name, into: toMealLabel(ctx.meal) }))}
      />
    </>
  );
}
