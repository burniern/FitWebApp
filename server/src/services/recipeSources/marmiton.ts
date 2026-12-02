import { extractLinks, type SearchAdapter } from './types';

/**
 * Marmiton : `/recettes/recherche.aspx?aqt=<terme>` (permis par robots.txt tant que l'URL ne contient ni « page »
 * ni « start » : première page uniquement). Résultats : liens relatifs `/recettes/recette_<slug>_<n>.aspx`.
 */
export const marmiton: SearchAdapter = {
  site: 'marmiton.org',
  label: 'Marmiton',
  searchUrl: (q) => `https://www.marmiton.org/recettes/recherche.aspx?aqt=${encodeURIComponent(q).replace(/%20/g, '+')}`,
  // Les résultats sont des liens relatifs ; les liens absolus de la page sont la navigation (recettes du moment).
  parse: (html, pageUrl) =>
    extractLinks(html, pageUrl, (p) => /^\/recettes\/recette_[a-z0-9-]+_\d+\.aspx$/i.test(p), 12, (href) => href.startsWith('/')),
};
