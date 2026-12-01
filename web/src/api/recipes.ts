import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Recipe, RecipeInput } from '@shared/types';
import { api } from './client';
import { foodKeys } from './foods';

export const recipeKeys = {
  all: ['recipes'] as const,
  detail: (id: number) => ['recipes', 'detail', id] as const,
};

export function useRecipes() {
  return useQuery<Recipe[]>({
    queryKey: recipeKeys.all,
    queryFn: () => api<Recipe[]>('GET', '/api/recipes'),
  });
}

export function useRecipe(id: number | null) {
  const qc = useQueryClient();
  return useQuery<Recipe>({
    queryKey: recipeKeys.detail(id ?? 0),
    queryFn: () => api<Recipe>('GET', `/api/recipes/${id}`),
    enabled: id !== null,
    initialData: () => (id === null ? undefined : qc.getQueryData<Recipe[]>(recipeKeys.all)?.find((r) => r.id === id)),
    initialDataUpdatedAt: () => qc.getQueryState(recipeKeys.all)?.dataUpdatedAt,
  });
}

/** Les recettes sont aussi des aliments recherchables (source 'recipe') : invalide recettes et aliments. */
function invalidateRecipes(qc: ReturnType<typeof useQueryClient>) {
  void qc.invalidateQueries({ queryKey: recipeKeys.all });
  void qc.invalidateQueries({ queryKey: foodKeys.all });
}

/** Création (id absent → POST, 201) ou mise à jour (PUT). */
export function useSaveRecipe() {
  const qc = useQueryClient();
  return useMutation<Recipe, unknown, { id?: number | null; input: RecipeInput }>({
    mutationFn: ({ id, input }) =>
      id ? api<Recipe>('PUT', `/api/recipes/${id}`, input) : api<Recipe>('POST', '/api/recipes', input),
    onSuccess: (recipe) => {
      qc.setQueryData(recipeKeys.detail(recipe.id), recipe);
      invalidateRecipes(qc);
    },
  });
}

export function useDeleteRecipe() {
  const qc = useQueryClient();
  return useMutation<void, unknown, number>({
    mutationFn: (id) => api<void>('DELETE', `/api/recipes/${id}`),
    onSuccess: (_v, id) => {
      qc.setQueryData<Recipe[]>(recipeKeys.all, (list) => list?.filter((r) => r.id !== id));
      qc.removeQueries({ queryKey: recipeKeys.detail(id) });
      invalidateRecipes(qc);
    },
  });
}
