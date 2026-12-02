/**
 * Hôtes d'images des recettes (phase 10) : les photos sont chargées par le navigateur directement depuis le site
 * d'origine (aucune copie, aucun proxy). L'API ne renvoie une `image_url` que si son hôte figure dans cette liste,
 * qui est aussi reprise dans la CSP `img-src` du serveur (plugins/security.ts).
 *
 * Liste = chaque site autorisé (RECIPE_SITES) et ses sous-domaines + hôtes d'images connus, relevés dans le JSON-LD
 * (ou les microdonnées) d'une vraie recette de chaque site (curl, 2026-12-02) :
 * | Site               | Hôte(s) de l'image publiée                                       |
 * |--------------------|------------------------------------------------------------------|
 * | marmiton.org       | assets.afcdn.com                                                 |
 * | swissmilk.ch       | res.cloudinary.com (/swissmilk/…), api.swissmilk.ch (sous-domaine)|
 * | bettybossi.ch      | media.bettybossi.ch (sous-domaine)                               |
 * | cuisineaz.com      | img.cuisineaz.com (sous-domaine)                                 |
 * | 750g.com           | static.750g.com (sous-domaine)                                   |
 * | ricardocuisine.com | ucarecdn.com, images.ricardocuisine.com (sous-domaine)           |
 * | fooby.ch           | non vérifiable (site injoignable depuis l'environnement) : sous-domaines seulement |
 */

/** Hôtes d'images hors du domaine du site, par site. */
export const KNOWN_IMAGE_HOSTS: Readonly<Record<string, readonly string[]>> = {
  'marmiton.org': ['assets.afcdn.com'],
  'swissmilk.ch': ['res.cloudinary.com'],
  'ricardocuisine.com': ['ucarecdn.com'],
};

/** Hôtes d'images autorisés (« site », « *.site », hôtes connus), triés — exposés dans PublicConfig. */
export function recipeImageHosts(sites: readonly string[]): string[] {
  const out = new Set<string>();
  for (const site of sites) {
    out.add(site);
    out.add(`*.${site}`);
    for (const h of KNOWN_IMAGE_HOSTS[site] ?? []) out.add(h);
  }
  return [...out].sort();
}

/** Sources CSP (`https://hôte`, `https://*.site`) des images des sites autorisés, triées. */
export function recipeImageCspSources(sites: readonly string[]): string[] {
  return recipeImageHosts(sites).map((h) => `https://${h}`);
}

/**
 * Vrai si l'hôte est autorisé pour les images d'une recette du site `site` (site enregistré à l'import, donc
 * autorisé par RECIPE_SITES à ce moment ; un site retiré ensuite n'est plus dans la CSP).
 */
export function isAllowedImageHost(host: string, site: string): boolean {
  const h = host.toLowerCase();
  if (h === site || h.endsWith(`.${site}`)) return true;
  return (KNOWN_IMAGE_HOSTS[site] ?? []).includes(h);
}

/**
 * URL d'image publiable (https, sans identifiants ni port, hôte autorisé pour ce site), sinon null.
 * Les URL externes ne sont jamais récupérées par le serveur.
 */
export function publicImageUrl(raw: string | null, site: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:' || u.username || u.password || u.port || raw.length > 2048) return null;
    return isAllowedImageHost(u.hostname, site) ? u.toString() : null;
  } catch {
    return null;
  }
}
