/**
 * Adaptateurs de recherche de recettes (une source par site, première page de résultats uniquement).
 *
 * Faisabilité vérifiée en réel le 2026-12-02 (curl, User-Agent « FitWebApp/1.0 (usage personnel) ») :
 * | Site               | Recherche sans JavaScript                                        | Recette structurée         |
 * |--------------------|------------------------------------------------------------------|----------------------------|
 * | marmiton.org       | OUI : /recettes/recherche.aspx?aqt=<terme> (robots : permis sans  | JSON-LD Recipe (@graph)    |
 * |                    | « page »/« start ») → adaptateur                                 |                            |
 * | swissmilk.ch       | OUI : /fr/recherche/?q=<terme> (robots : permis) → adaptateur     | microdonnées Recipe (pas de|
 * |                    |                                                                  | JSON-LD Recipe) → repli    |
 * | bettybossi.ch      | NON : /fr/recherche/ interdit par robots.txt → import par lien   | JSON-LD Recipe             |
 * | cuisineaz.com      | NON : recherche_terme.aspx interdit par robots.txt → import       | JSON-LD Recipe             |
 * | 750g.com           | NON : /recherche/ interdit ; /genius/ = assistant IA en JS        | JSON-LD Recipe             |
 * | ricardocuisine.com | NON : résultats chargés en JavaScript (API /api/ interdite)      | JSON-LD Recipe             |
 * | fooby.ch           | NON VÉRIFIABLE : connexion refusée depuis l'environnement de test| — (import par lien)        |
 * | cuisine-libre.fr   | site sans rapport (blog de restaurants), aucune recette structurée| aucune ; .org ne répond plus|
 *
 * Un adaptateur en panne (HTML modifié, site injoignable) est ignoré : les autres sources et la bibliothèque
 * continuent de fonctionner (`sources_used` le signale).
 */
import { marmiton } from './marmiton';
import { swissmilk } from './swissmilk';
import type { SearchAdapter } from './types';

export type { SearchAdapter } from './types';
export { extractLinks } from './types';

export const SEARCH_ADAPTERS: readonly SearchAdapter[] = [marmiton, swissmilk];

/** Adaptateurs dont le site est autorisé par la configuration. */
export function enabledAdapters(sites: readonly string[]): SearchAdapter[] {
  return SEARCH_ADAPTERS.filter((a) => sites.includes(a.site));
}

