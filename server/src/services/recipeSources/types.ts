export interface SearchAdapter {
  /** Domaine (élément de RECIPE_SITES). */
  site: string;
  /** Nom affiché. */
  label: string;
  /** URL de la première page de résultats pour un terme. */
  searchUrl(query: string): string;
  /** Liens de recettes de la page de résultats. */
  parse(html: string, pageUrl: string): string[];
}

/** Liens absolus uniques, sur l'hôte du site, conformes au motif de recette de l'adaptateur (12 au plus). */
export function extractLinks(
  html: string,
  base: string,
  isRecipePath: (path: string) => boolean,
  max = 12,
  hrefFilter: (href: string) => boolean = () => true,
): string[] {
  const out: string[] = [];
  const baseUrl = new URL(base);
  const re = /<a\s[^>]*?href\s*=\s*["']([^"'#]+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null && out.length < max) {
    if (!hrefFilter(m[1]!)) continue;
    let u: URL;
    try {
      u = new URL(m[1]!.replace(/&amp;/g, '&'), baseUrl);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:' || u.hostname !== baseUrl.hostname) continue;
    if (!isRecipePath(u.pathname)) continue;
    u.search = '';
    u.hash = '';
    const s = u.toString();
    if (!out.includes(s)) out.push(s);
  }
  return out;
}
