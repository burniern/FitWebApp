import type { FastifyInstance } from 'fastify';
import type { Macros, Micros } from '../../shared/types';
import type { FetchFn } from '../src/types';

export interface FetchCall {
  url: string;
  headers: Record<string, string>;
}

/** fetch simulé : `handler` reçoit l'URL et renvoie une Response (ou lève). Les appels sont enregistrés. */
export function mockFetch(handler: (url: string) => Response | Promise<Response>): { fetch: FetchFn; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((v, k) => (headers[k] = v));
    calls.push({ url, headers });
    return handler(url);
  }) as FetchFn;
  return { fetch, calls };
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export const NUTELLA_CODE = '3017620422003';

/** Réponse réelle (abrégée) de l'API v2 produit d'Open Food Facts. */
export const NUTELLA = {
  code: NUTELLA_CODE,
  product: {
    brands: 'Ferrero, Nutella',
    categories: 'Desserts, Cocoa and hazelnuts spreads, Confectionary based spreads',
    code: NUTELLA_CODE,
    generic_name_fr: 'Pâte à tartiner aux noisettes et au cacao',
    nutriments: {
      'carbohydrates_100g': 57.5,
      'energy-kcal_100g': 539,
      'energy_100g': 2252,
      'fat_100g': 30.9,
      'fiber_100g': 0,
      'proteins_100g': 6.3,
      'salt_100g': 0.107,
      'saturated-fat_100g': 10.6,
      'sodium_100g': 0.0428,
      'sugars_100g': 56.3,
      'calcium_100g': 0.12,
      'vitamin-e_100g': 0.0037,
      'vitamin-d_100g': 0.0000025,
    },
    product_name: 'Nutella',
    product_name_fr: 'Nutella',
    serving_size: '15 g',
    serving_quantity: 15,
  },
  status: 1,
  status_verbose: 'product found',
};

export const NOT_FOUND = { code: '7610000000000', status: 0, status_verbose: 'product not found' };

export function offProduct(code: string, name: string, nutriments: Record<string, number | string>) {
  return { code, product: { code, product_name: name, brands: 'xx:Marque', nutriments }, status: 1 };
}

export const per100 = (kcal: number, p: number, c: number, f: number, extra: Partial<Macros> & { micros?: Micros } = {}) => ({
  kcal,
  protein_g: p,
  carbs_g: c,
  fat_g: f,
  fiber_g: null,
  sugars_g: null,
  sat_fat_g: null,
  salt_g: null,
  ...extra,
});

export function request(app: FastifyInstance, cookie: string) {
  return (method: 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object) =>
    app.inject({ method, url, cookies: { fw_session: cookie }, ...(payload === undefined ? {} : { payload }) });
}
