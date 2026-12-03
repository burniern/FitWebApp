import { useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { MeResponse, UserPreferences } from '@shared/types';
import { getPreferences, normalizePreferences, setPreferences } from '../lib/preferences';
import { api } from './client';
import { queryKeys } from './hooks';

/**
 * PUT /api/account/preferences (objet partiel) → préférences complètes. Application immédiate (optimiste) :
 * le thème, la langue et le confort changent avant la réponse ; retour à l'état précédent en cas d'erreur.
 */
export function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<UserPreferences>) => api<UserPreferences>('PUT', '/api/account/preferences', patch),
    onMutate: (patch) => {
      const previous = getPreferences();
      setPreferences(patch);
      return { previous };
    },
    onSuccess: (saved) => {
      qc.setQueryData<MeResponse | null>(queryKeys.me, (m) => (m ? { ...m, preferences: saved } : m));
      setPreferences(saved);
    },
    onError: (_e, _patch, ctx) => {
      if (ctx) setPreferences(ctx.previous);
    },
  });
}

/**
 * Synchronise le magasin local avec `MeResponse.preferences` à chaque mise à jour de la session
 * (connexion, rafraîchissement, inscription) : le serveur fait foi une fois connecté.
 */
export function PreferencesSync() {
  const qc = useQueryClient();
  useEffect(() => {
    const sync = () => {
      const me = qc.getQueryData<MeResponse | null>(queryKeys.me);
      if (me?.preferences) setPreferences(normalizePreferences(me.preferences, getPreferences()));
    };
    sync();
    return qc.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.query.queryKey[0] === queryKeys.me[0]) sync();
    });
  }, [qc]);
  return null;
}
