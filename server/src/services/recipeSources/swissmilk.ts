import { extractLinks, type SearchAdapter } from './types';

/**
 * Swissmilk : `/fr/recherche/?q=<terme>` rendu côté serveur (permis par robots.txt pour notre agent ; seuls les
 * robots d'entraînement d'IA sont exclus des recettes). Résultats : `/fr/recettes-idees/recettes/<code>/<slug>/`.
 */
export const swissmilk: SearchAdapter = {
  site: 'swissmilk.ch',
  label: 'Swissmilk',
  searchUrl: (q) => `https://www.swissmilk.ch/fr/recherche/?q=${encodeURIComponent(q)}`,
  parse: (html, pageUrl) =>
    extractLinks(html, pageUrl, (p) => /^\/fr\/recettes-idees\/recettes\/[A-Za-z0-9_-]+\/[a-z0-9-]+\/?$/.test(p)),
};
