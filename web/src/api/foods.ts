import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Food, FoodInput, FoodSearchResponse, PhotoAnalysis } from '@shared/types';
import { api } from './client';
import { queryKeys } from './hooks';

export const foodKeys = {
  all: ['foods'] as const,
  search: (q: string) => ['foods', 'search', q] as const,
  recent: ['foods', 'recent'] as const,
  favorites: ['foods', 'favorites'] as const,
  detail: (id: number) => ['foods', 'detail', id] as const,
};

/** Longueur minimale de la requête avant d'interroger l'API. */
export const SEARCH_MIN_CHARS = 2;

/** Recherche d'aliments (base locale + Open Food Facts). Utilisée par l'ajout au journal et l'éditeur de recette. */
export function useFoodSearch(q: string) {
  const query = q.trim();
  return useQuery<FoodSearchResponse>({
    queryKey: foodKeys.search(query),
    queryFn: ({ signal }) =>
      api<FoodSearchResponse>('GET', `/api/foods/search?q=${encodeURIComponent(query)}&limit=30`, undefined, { signal }),
    enabled: query.length >= SEARCH_MIN_CHARS,
    placeholderData: keepPreviousData,
    staleTime: 5 * 60_000,
  });
}

export function useRecentFoods() {
  return useQuery<Food[]>({ queryKey: foodKeys.recent, queryFn: () => api<Food[]>('GET', '/api/foods/recent') });
}

export function useFavoriteFoods() {
  return useQuery<Food[]>({ queryKey: foodKeys.favorites, queryFn: () => api<Food[]>('GET', '/api/foods/favorites') });
}

export function useFood(id: number | null) {
  return useQuery<Food>({
    queryKey: foodKeys.detail(id ?? 0),
    queryFn: () => api<Food>('GET', `/api/foods/${id}`),
    enabled: id !== null,
  });
}

/** Recherche par code-barres : 200 Food · 404 NOT_FOUND · 503 UPSTREAM_UNAVAILABLE (lève ApiErrorClass). */
export function fetchBarcode(code: string): Promise<Food> {
  return api<Food>('GET', `/api/foods/barcode/${encodeURIComponent(code)}`);
}

export function useCreateFood() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: FoodInput) => api<Food>('POST', '/api/foods', input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: foodKeys.all }),
  });
}

export function useToggleFoodFavorite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, favorite }: { id: number; favorite: boolean }) =>
      api<Food>('POST', `/api/foods/${id}/favorite`, { favorite }),
    onSuccess: (food) => {
      qc.setQueryData(foodKeys.detail(food.id), food);
      void qc.invalidateQueries({ queryKey: foodKeys.favorites });
      // Met à jour l'étoile dans les résultats de recherche déjà chargés.
      qc.setQueriesData<FoodSearchResponse>({ queryKey: ['foods', 'search'] }, (old) =>
        old ? { ...old, items: old.items.map((f) => (f.id === food.id ? food : f)) } : old,
      );
      qc.setQueryData<Food[]>(foodKeys.recent, (old) => old?.map((f) => (f.id === food.id ? food : f)));
    },
  });
}

/** Analyse IA d'une photo de repas (multipart, champ « photo »). */
export function useAnalyzePhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (photo: Blob) => {
      const form = new FormData();
      form.append('photo', photo, 'repas.jpg');
      return api<PhotoAnalysis>('POST', '/api/ai/analyze-photo', form);
    },
    // Quota IA (`me.ai.used_today`) à rafraîchir après chaque appel.
    onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
  });
}
