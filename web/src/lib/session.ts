/**
 * Isolation des données locales entre utilisateurs d'un même appareil (docs/SECURITE.md §4 « Service worker ») :
 * à la déconnexion et au changement d'utilisateur, on vide le cache React Query, la séance en cours et le plan
 * de batch cooking hors ligne, le cache du coach (IndexedDB),
 * le minuteur de repos et les caches de données du service worker (`api-*`).
 */
import { cardioStore, stopwatch } from './cardio';
import type { QueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@shared/types';
import { REST_TIMER_KEY, restTimer } from './restTimer';
import { workoutStore } from './workoutStore';
import { batchStore } from './batchStore';
import { wipeCoachCache } from './coachCache';
import { BATCH_WATCH_KEY } from './batchWatch';
import { CLEAR_USER_CACHES } from './swRoutes';

export const LAST_USER_KEY = 'fw-last-user';
/** Message envoyé au service worker (qui vide aussi ses caches `api-*`). */
export const CLEAR_CACHES_MESSAGE = { type: CLEAR_USER_CACHES } as const;

/** Supprime les caches de données (`api-*`) du service worker. Les images (`media`) et l'app shell restent. */
export async function clearApiCaches(): Promise<number> {
  let removed = 0;
  try {
    if (typeof caches !== 'undefined') {
      const names = await caches.keys();
      const results = await Promise.all(names.filter((n) => n.startsWith('api-')).map((n) => caches.delete(n)));
      removed = results.filter(Boolean).length;
    }
  } catch {
    // CacheStorage indisponible (navigation privée, contexte non sécurisé)
  }
  try {
    navigator.serviceWorker?.controller?.postMessage(CLEAR_CACHES_MESSAGE);
  } catch {
    // pas de service worker actif
  }
  return removed;
}

function safeLocal(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Efface toutes les données locales liées à un utilisateur. */
export async function clearLocalUserData(qc: QueryClient | null): Promise<void> {
  qc?.cancelQueries().catch(() => undefined);
  // Toutes les requêtes en cache (pas `clear()`, qui supprimerait aussi la mutation en cours et ses rappels).
  qc?.removeQueries();
  try {
    restTimer.skip();
  } catch {
    // minuteur déjà arrêté
  }
  safeLocal()?.removeItem(REST_TIMER_KEY);
  safeLocal()?.removeItem(BATCH_WATCH_KEY);
  stopwatch.clear();
  await Promise.all([
    workoutStore.wipe().catch(() => undefined),
    cardioStore.wipe().catch(() => undefined),
    batchStore().wipe().catch(() => undefined),
    wipeCoachCache().catch(() => undefined),
    clearApiCaches(),
  ]);
}

/**
 * Après une connexion réussie (mot de passe, passkey, invitation, réinitialisation) : si un autre utilisateur
 * s'était connecté sur cet appareil, on efface ses données locales (une session expirée ne passe pas par la
 * déconnexion). Puis on mémorise l'identifiant et on installe la nouvelle session dans le cache.
 */
export async function onSessionStarted(qc: QueryClient, me: MeResponse | null | undefined, meKey: readonly unknown[]): Promise<void> {
  const store = safeLocal();
  const id = me?.user?.id;
  const previous = store?.getItem(LAST_USER_KEY) ?? null;
  if (id !== undefined && previous !== null && previous !== String(id)) {
    await clearLocalUserData(qc);
  } else {
    // Même utilisateur : on garde la séance en cours, mais aucune donnée de l'ancienne session en cache.
    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] });
  }
  if (id !== undefined) store?.setItem(LAST_USER_KEY, String(id));
  if (me && typeof me === 'object' && 'authenticated' in me) qc.setQueryData(meKey, me);
  else await qc.invalidateQueries({ queryKey: meKey });
}
