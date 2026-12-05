import { useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { MeResponse, UserPreferences } from '@shared/types';
import { getPreferences, normalizePreferences, setPreferences } from '../lib/preferences';
import { api } from './client';
import { queryKeys } from './hooks';

/**
 * Enregistrements successifs : les requêtes partent l'une après l'autre (le serveur les applique dans l'ordre
 * des gestes) et seule la réponse de la DERNIÈRE est appliquée localement. Ainsi deux changements rapides
 * (thème puis confort) ne s'écrasent pas : la réponse du premier, qui ignore encore le second, ne ramène pas
 * l'interface en arrière. En cas d'échec, seuls les champs de ce changement qu'aucun changement plus récent n'a
 * touchés reviennent à leur valeur précédente.
 */
let chain: Promise<unknown> = Promise.resolve();
let lastSeq = 0;
const lastWriter = new Map<keyof UserPreferences, number>();

/** Tests : réinitialise la file d'enregistrement. */
export function resetPreferenceQueueForTests(): void {
  chain = Promise.resolve();
  lastSeq = 0;
  lastWriter.clear();
}

function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const next = chain.then(run, run);
  chain = next.catch(() => undefined);
  return next;
}

interface SaveContext {
  seq: number;
  previous: UserPreferences;
  keys: Array<keyof UserPreferences>;
}

/**
 * PUT /api/account/preferences (objet partiel) → préférences complètes. Application immédiate (optimiste) :
 * le thème, la langue et le confort changent avant la réponse ; retour à l'état précédent en cas d'erreur.
 */
export function useSavePreferences() {
  const qc = useQueryClient();
  return useMutation<UserPreferences, Error, Partial<UserPreferences>, SaveContext>({
    mutationFn: (patch) => enqueue(() => api<UserPreferences>('PUT', '/api/account/preferences', patch)),
    onMutate: (patch) => {
      const previous = getPreferences();
      const seq = ++lastSeq;
      const keys = Object.keys(patch) as Array<keyof UserPreferences>;
      keys.forEach((k) => lastWriter.set(k, seq));
      setPreferences(patch);
      return { seq, previous, keys };
    },
    onSuccess: (saved, _patch, ctx) => {
      // Une réponse plus ancienne ne doit pas écraser un changement plus récent encore en cours.
      if (ctx.seq !== lastSeq) return;
      qc.setQueryData<MeResponse | null>(queryKeys.me, (m) => (m ? { ...m, preferences: saved } : m));
      const languageChanged = ctx.keys.includes('locale') && ctx.previous.locale !== saved.locale;
      setPreferences(saved);
      // Phase 14 : noms d'aliments, d'exercices et de programmes rédigés par le serveur dans la langue du compte.
      if (languageChanged) void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== queryKeys.me[0] });
    },
    onError: (_e, _patch, ctx) => {
      if (!ctx) return;
      const revert: Partial<UserPreferences> = {};
      for (const k of ctx.keys) {
        if (lastWriter.get(k) === ctx.seq) Object.assign(revert, { [k]: ctx.previous[k] });
      }
      if (Object.keys(revert).length) setPreferences(revert);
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
