/**
 * Règles de cache du service worker (fonctions pures, testées ; importées par `sw.ts`).
 * Seul le catalogue d'exercices est mis en cache (réseau d'abord) : liste, méta et fiche. Les routes
 * personnelles (`/api/exercises/:id/last`, `/progress`…) et le reste de l'API ne le sont jamais.
 */

export const CATALOG_CACHE = 'api-catalog';
/** Ancien cache (avant la phase 7) qui pouvait contenir des données personnelles : supprimé à l'activation. */
export const LEGACY_CACHES: readonly string[] = ['api-exercises'];
export const CLEAR_USER_CACHES = 'CLEAR_USER_CACHES';

const CATALOG_RE = /^\/api\/exercises(?:\/(?:meta|[^/]+))?\/?$/;

export function isCatalogPath(pathname: string): boolean {
  return CATALOG_RE.test(pathname);
}

/** Caches de données utilisateur à vider à la déconnexion. */
export const isUserDataCache = (name: string): boolean => name.startsWith('api-');
