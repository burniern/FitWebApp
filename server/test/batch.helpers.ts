import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FetchFn } from '../src/types';
import type { LookupFn } from '../src/services/recipeFetcher';

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'recipes');
export const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');

/** DNS simulé : toujours une adresse publique (documentée), sauf hôtes listés. */
export function fakeDns(overrides: Record<string, string[]> = {}): LookupFn & { calls: string[] } {
  const calls: string[] = [];
  const fn = (async (host: string) => {
    calls.push(host);
    const addrs = overrides[host] ?? ['151.101.1.1'];
    return addrs.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
  }) as LookupFn & { calls: string[] };
  fn.calls = calls;
  return fn;
}

export type Route = (init: RequestInit | undefined) => Response | Promise<Response>;

export const html = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8', ...headers } });
export const text = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/plain' } });
export const redirect = (location: string, status = 302) => new Response(null, { status, headers: { location } });

/**
 * Web simulé : URL exacte → réponse. robots.txt absent → 404 (tout permis). Toute autre URL inconnue → 404.
 * Les appels sont enregistrés (URL, en-têtes).
 */
export function fakeWeb(routes: Record<string, Route>): { fetch: FetchFn; calls: Array<{ url: string; headers: Record<string, string> }> } {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url, headers });
    if (init?.redirect !== 'manual') throw new Error('redirect: manual attendu');
    const route = routes[url];
    if (route) return route(init);
    return new Response('introuvable', { status: 404 });
  }) as FetchFn;
  return { fetch, calls };
}

/** Image JPEG minimale (signature valide). */
export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(64, 1)]);
export const image = (body: Buffer, type = 'image/jpeg') =>
  new Response(new Uint8Array(body), { status: 200, headers: { 'content-type': type } });

/** Sommeil simulé (horloge monotone avancée sans attendre). */
export function fakeTime(): { sleep: (ms: number) => Promise<void>; monotonic: () => number; slept: number[] } {
  let t = 0;
  const slept: number[] = [];
  return {
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
    monotonic: () => t,
    slept,
  };
}

// ───────────── Web de recettes simulé (parcours complet) ─────────────

export interface SynthRecipe {
  slug: string;
  title: string;
  ingredients: string[];
  steps: string[];
  servings?: number;
  total?: string;
  image?: string | null;
}

/** Page de recette avec JSON-LD Recipe (forme Marmiton : @graph). */
export function recipeHtml(r: SynthRecipe): string {
  const ld = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', name: 'Site' },
      {
        '@type': 'Recipe',
        name: r.title,
        recipeYield: `${r.servings ?? 4} personnes`,
        totalTime: r.total ?? 'PT45M',
        prepTime: 'PT15M',
        recipeIngredient: r.ingredients,
        recipeInstructions: r.steps.map((text) => ({ '@type': 'HowToStep', text })),
        image: r.image === null ? undefined : [r.image ?? `https://assets.afcdn.com/recipe/${r.slug}.jpg`],
      },
    ],
  };
  return `<!DOCTYPE html><html><head><script type="application/ld+json">${JSON.stringify(ld)}</script></head><body></body></html>`;
}

export const MAIN_RECIPES: SynthRecipe[] = [
  {
    slug: 'chili-con-carne_1001',
    title: 'Chili con carne',
    ingredients: ['500 g de bœuf haché', '2 oignons', '1 boîte de haricots rouges', '1 boîte de tomates concassées', '200 g de riz', '1 c. à soupe d’huile d’olive', 'sel'],
    steps: ['Faire revenir les oignons dans une poêle.', 'Ajouter la viande, les tomates et les haricots, laisser mijoter 30 min.', 'Cuire le riz.'],
  },
  {
    slug: 'poulet-au-four-et-legumes_1002',
    title: 'Poulet au four et légumes',
    ingredients: ['600 g de blanc de poulet', '4 pommes de terre', '2 courgettes', '2 c. à soupe d’huile d’olive', 'poivre'],
    steps: ['Préchauffer le four à 200 °C.', 'Couper les légumes et le poulet.', 'Enfourner 35 min.'],
  },
  {
    slug: 'gratin-de-pates-au-jambon_1003',
    title: 'Gratin de pâtes au jambon',
    ingredients: ['300 g de pâtes', '200 g de jambon', '3 dl de lait', '100 g de gruyère râpé'],
    steps: ['Cuire les pâtes dans une casserole d’eau bouillante.', 'Mélanger avec le jambon et le lait, parsemer de gruyère.', 'Gratiner au four 20 min.'],
  },
  {
    slug: 'curry-de-pois-chiches_1004',
    title: 'Curry de pois chiches',
    ingredients: ['2 boîtes de pois chiches', '4 dl de lait de coco', '1 oignon', '200 g d’épinards', '200 g de riz basmati', '1 c. à soupe de curry'],
    steps: ['Faire revenir l’oignon dans une sauteuse.', 'Ajouter les pois chiches, le lait de coco et le curry, mijoter 20 min.', 'Ajouter les épinards.'],
  },
  {
    slug: 'souffle-au-fromage_1005',
    title: 'Soufflé au fromage',
    ingredients: ['4 oeufs', '100 g de gruyère', '2 dl de lait'],
    steps: ['Préchauffer le four.', 'Servir immédiatement.'],
  },
  {
    slug: 'risotto-au-thermomix_1006',
    title: 'Risotto au Thermomix',
    ingredients: ['300 g de riz arborio', '1 l de bouillon de légumes', '50 g de parmesan'],
    steps: ['Mettre le riz dans le bol du Thermomix, 2 min / vit. 1.', 'Cuire 18 min / 100 °C / sens inverse.'],
  },
];

export const BREAKFAST_RECIPES: SynthRecipe[] = [
  {
    slug: 'overnight-oats-banane_2001',
    title: 'Overnight oats à la banane',
    ingredients: ['80 g de flocons d’avoine', '2 dl de lait', '150 g de yaourt nature', '1 banane'],
    steps: ['Mélanger tous les ingrédients dans un bocal.', 'Réserver une nuit au réfrigérateur.'],
    servings: 2,
  },
];

export const SNACK_RECIPES: SynthRecipe[] = [
  {
    slug: 'energy-balls-dattes_3001',
    title: 'Energy balls dattes et amandes',
    ingredients: ['150 g de dattes', '100 g d’amandes', '2 c. à soupe de cacao en poudre'],
    steps: ['Mixer les dattes et les amandes.', 'Former des boules.'],
    servings: 10,
  },
];

export const MARMITON_REAL = 'https://www.marmiton.org/recettes/recette_curry-de-lentilles-aux-carottes_81831.aspx';
export const SWISSMILK_REAL = 'https://www.swissmilk.ch/fr/recettes-idees/recettes/SM2023_DIVE_115/curry-de-lentilles/';
const mUrl = (slug: string) => `https://www.marmiton.org/recettes/recette_${slug}.aspx`;

const BREAKFAST_WORDS = ['oats', 'granola', 'muffins salés', 'pancakes', 'porridge', 'bircher', 'cake aux bananes', 'frittata', 'petit-déjeuner'];
const SNACK_WORDS = ['energy', 'barres de céréales', 'houmous', 'muffins', 'cookies', 'cake salé', 'rochers'];

/** Routes du web simulé : robots.txt, recherches Marmiton/Swissmilk, pages de recettes, images. */
export function recipeWebRoutes(): { routes: Record<string, Route>; handler: (url: string) => Response | null } {
  const pages = new Map<string, string>();
  for (const r of [...MAIN_RECIPES, ...BREAKFAST_RECIPES, ...SNACK_RECIPES]) pages.set(mUrl(r.slug), recipeHtml(r));
  pages.set(MARMITON_REAL, fixture('marmiton-recette.html'));
  pages.set(SWISSMILK_REAL, fixture('swissmilk-recette.html'));
  const resultsPage = (urls: string[]) =>
    `<html><body><nav><a href="https://www.marmiton.org/recettes/recette_buche_1.aspx">Bûche</a></nav>${urls
      .map((u) => `<a href="${new URL(u).pathname}" class="card">Recette</a>`)
      .join('\n')}</body></html>`;
  const routes: Record<string, Route> = {
    'https://www.marmiton.org/robots.txt': () =>
      text('User-agent: *\nDisallow: /recettes/recherche.aspx?aqt=*page*\nDisallow: /recettes/recherche.aspx?aqt=*start*\n'),
    'https://www.swissmilk.ch/robots.txt': () => text('User-agent: GPTBot\nDisallow: /fr/recettes-idees/recettes/\n\nUser-agent: *\nDisallow: /api-shop/\n'),
  };
  const handler = (url: string): Response | null => {
    const u = new URL(url);
    if (u.hostname === 'www.marmiton.org' && u.pathname === '/recettes/recherche.aspx') {
      const q = (u.searchParams.get('aqt') ?? '').toLowerCase();
      const list = BREAKFAST_WORDS.some((w) => q.includes(w))
        ? BREAKFAST_RECIPES
        : SNACK_WORDS.some((w) => q.includes(w))
          ? SNACK_RECIPES
          : MAIN_RECIPES;
      const urls = list.map((r) => mUrl(r.slug));
      if (list === MAIN_RECIPES) urls.push(MARMITON_REAL);
      return html(resultsPage(urls));
    }
    if (u.hostname === 'www.swissmilk.ch' && u.pathname === '/fr/recherche/') {
      const q = (u.searchParams.get('q') ?? '').toLowerCase();
      if (BREAKFAST_WORDS.some((w) => q.includes(w)) || SNACK_WORDS.some((w) => q.includes(w))) return html('<html><body>Aucun résultat</body></html>');
      return html(fixture('swissmilk-recherche.html'));
    }
    const page = pages.get(url);
    if (page) return html(page);
    if (u.hostname === 'assets.afcdn.com' || u.hostname === 'res.cloudinary.com') return image(JPEG);
    return null;
  };
  return { routes, handler };
}

/** fetch simulé pour le parcours complet (tous les appels enregistrés). */
export function recipeWeb(): { fetch: FetchFn; calls: Array<{ url: string; headers: Record<string, string> }>; override: Map<string, Route> } {
  const { routes, handler } = recipeWebRoutes();
  const override = new Map<string, Route>();
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url, headers });
    if (init?.redirect !== 'manual') throw new Error('redirect: manual attendu');
    const o = override.get(url);
    if (o) return o(init);
    const r = routes[url];
    if (r) return r(init);
    return handler(url) ?? new Response('introuvable', { status: 404 });
  }) as FetchFn;
  return { fetch, calls, override };
}
