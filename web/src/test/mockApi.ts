import { vi } from 'vitest';

export type Handler = (init: RequestInit | undefined, url: string) => { status: number; body?: unknown };

export function json(status: number, body?: unknown): Response {
  return body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Simule `fetch` : clé « MÉTHODE /chemin » (chemin sans query string, ou avec si présent dans la table). */
export function mockApi(routes: Record<string, Handler>) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const handler = routes[`${method} ${url}`] ?? routes[`${method} ${url.split('?')[0]}`];
    if (!handler) return json(404, { error: { code: 'NOT_FOUND', message: 'Introuvable.' } });
    const r = handler(init, url);
    return json(r.status, r.body);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

export const bodyOf = <T>(init: RequestInit | undefined): T => JSON.parse(String(init?.body)) as T;
