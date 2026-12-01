import { useCallback, useEffect, useState } from 'react';
import type { MealFavorite, Recipe } from '@shared/types';
import { useLogMealFavorite, useMealFavorites } from '../../api/diary';
import { useFood } from '../../api/foods';
import { useRecipes } from '../../api/recipes';
import { errorMessage } from '../../api/client';
import { Button, EmptyState, ErrorState, Spinner, useToast } from '../../components';
import { IconChevronRight } from '../../components/icons';
import { IconStar, MacroLine, QuantitySheet } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatGrams, formatKcal } from '../../lib/format';
import { toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

export function FavoritesTab({ ctx }: { ctx: AddContext }) {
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
        title="Aucun favori pour l’instant"
        description="Dans le journal, utilisez le menu « … » d’un repas pour l’enregistrer en favori. Vos recettes (Profil › Recettes) apparaissent aussi ici."
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="meal-fav-title">
        <h2 id="meal-fav-title" className="mb-2 px-1 text-sm font-semibold uppercase tracking-wide text-muted">
          Repas favoris
        </h2>
        {favorites.isError ? (
          <ErrorState error={favorites.error} onRetry={() => void favorites.refetch()} />
        ) : favItems.length === 0 ? (
          <p className="px-1 text-sm text-muted">Aucun repas favori.</p>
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
          Recettes
        </h2>
        {recipes.isError ? (
          <ErrorState error={recipes.error} onRetry={() => void recipes.refetch()} />
        ) : recipeItems.length === 0 ? (
          <p className="px-1 text-sm text-muted">Aucune recette.</p>
        ) : (
          <ul className="-mx-3">
            {recipeItems.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setRecipe(r)}
                  data-testid="recipe-row"
                  className="flex min-h-[60px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left active:bg-surface2"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate font-medium">{r.name}</span>
                    <span className="text-sm text-muted">
                      {r.servings} portion{r.servings > 1 ? 's' : ''} · {formatKcal(r.per_serving.kcal)} / portion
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
  const [open, setOpen] = useState(false);
  const log = useLogMealFavorite();
  const n = favorite.items.length;
  return (
    <li className="rounded-2xl border border-border/60 bg-surface">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        data-testid="meal-favorite-row"
        className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-medium">{favorite.name}</span>
          <span className="text-sm text-muted">
            {n} aliment{n > 1 ? 's' : ''} · {formatKcal(favorite.totals.kcal)}
          </span>
        </span>
        <IconChevronRight className={cn('shrink-0 text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {open && (
        <div className="flex flex-col gap-3 border-t border-border/40 px-4 pb-4 pt-2">
          <ul className="text-sm">
            {favorite.items.map((it, i) => (
              <li key={i} className="flex justify-between gap-2 py-1">
                <span className="truncate">{it.name}</span>
                <span className="shrink-0 tabular-nums text-muted">{formatGrams(it.quantity_g)}</span>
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
                { onSuccess: () => ctx.done(`« ${favorite.name} » ajouté ${toMealLabel(ctx.meal)}.`) },
              )
            }
          >
            Ajouter {toMealLabel(ctx.meal)}
          </Button>
        </div>
      )}
    </li>
  );
}

/** Charge l'aliment associé à la recette puis ouvre l'écran de quantité (raccourci « 1 portion »). */
function RecipeQuantity({ recipe, ctx, onClose }: { recipe: Recipe | null; ctx: AddContext; onClose: () => void }) {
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
          <Spinner size={36} label="Chargement de la recette…" />
        </div>
      )}
      <QuantitySheet
        food={recipe && food.data ? food.data : null}
        date={ctx.date}
        meal={ctx.meal}
        origin="recipe"
        initialQuantity={recipe?.per_serving.quantity_g}
        onClose={onClose}
        onAdded={(entry) => ctx.done(`« ${entry.name} » ajouté ${toMealLabel(ctx.meal)}.`)}
      />
    </>
  );
}
