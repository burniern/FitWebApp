import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { MealFavorite, MealFavoriteInput, Recipe, RecipeInput } from '@shared/types';
import { api } from './client';

export const recipeKeys = {
  recipes: ['recipes'] as const,
  recipe: (id: number) => ['recipes', id] as const,
  favorites: ['meal-favorites'] as const,
  /** Les recettes sont aussi des aliments recherchables. */
  foods: ['foods'] as const,
};

export function useRecipes() {
  return useQuery<Recipe[]>({
    queryKey: recipeKeys.recipes,
    queryFn: () => api<Recipe[]>('GET', '/api/recipes'),
  });
}

export function useRecipe(id: number | null) {
  const qc = useQueryClient();
  return useQuery<Recipe>({
    queryKey: recipeKeys.recipe(id ?? 0),
    queryFn: () => api<Recipe>('GET', `/api/recipes/${id}`),
    enabled: id !== null,
    initialData: () => (id === null ? undefined : qc.getQueryData<Recipe[]>(recipeKeys.recipes)?.find((r) => r.id === id)),
    initialDataUpdatedAt: () => qc.getQueryState(recipeKeys.recipes)?.dataUpdatedAt,
  });
}

/** Création (id absent → POST, 201) ou mise à jour (PUT). */
export function useSaveRecipe() {
  const qc = useQueryClient();
  return useMutation<Recipe, unknown, { id?: number | null; input: RecipeInput }>({
    mutationFn: ({ id, input }) =>
      id ? api<Recipe>('PUT', `/api/recipes/${id}`, input) : api<Recipe>('POST', '/api/recipes', input),
    onSuccess: (recipe) => {
      qc.setQueryData(recipeKeys.recipe(recipe.id), recipe);
      void qc.invalidateQueries({ queryKey: recipeKeys.recipes });
      void qc.invalidateQueries({ queryKey: recipeKeys.foods });
    },
  });
}

export function useDeleteRecipe() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/recipes/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<Recipe[]>(recipeKeys.recipes, (list) => list?.filter((r) => r.id !== id));
      qc.removeQueries({ queryKey: recipeKeys.recipe(id) });
      void qc.invalidateQueries({ queryKey: recipeKeys.recipes });
      void qc.invalidateQueries({ queryKey: recipeKeys.foods });
    },
  });
}

export function useMealFavorites() {
  return useQuery<MealFavorite[]>({
    queryKey: recipeKeys.favorites,
    queryFn: () => api<MealFavorite[]>('GET', '/api/meal-favorites'),
  });
}

export function useUpdateMealFavorite() {
  const qc = useQueryClient();
  return useMutation<MealFavorite, unknown, { id: number; input: MealFavoriteInput }>({
    mutationFn: ({ id, input }) => api<MealFavorite>('PUT', `/api/meal-favorites/${id}`, input),
    onSuccess: (fav) => {
      qc.setQueryData<MealFavorite[]>(recipeKeys.favorites, (list) => list?.map((f) => (f.id === fav.id ? fav : f)));
      void qc.invalidateQueries({ queryKey: recipeKeys.favorites });
    },
  });
}

export function useDeleteMealFavorite() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/meal-favorites/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<MealFavorite[]>(recipeKeys.favorites, (list) => list?.filter((f) => f.id !== id));
      void qc.invalidateQueries({ queryKey: recipeKeys.favorites });
    },
  });
}
