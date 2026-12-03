import { vi } from 'vitest';

/**
 * `window.matchMedia` simulé : largeur d'écran et préférences système (thème, contraste).
 * `setMedia({ width: 1440, dark: false })` met à jour les requêtes existantes et notifie les abonnés.
 */
export interface MediaState {
  width: number;
  dark: boolean;
  contrastMore: boolean;
}

export function mockMatchMedia(initial: Partial<MediaState> = {}) {
  const state: MediaState = { width: 390, dark: true, contrastMore: false, ...initial };
  const lists = new Set<{ query: string; listeners: Set<(e: MediaQueryListEvent) => void>; mql: MediaQueryList }>();

  const evaluate = (query: string): boolean => {
    const min = /\(min-width:\s*(\d+)px\)/.exec(query);
    if (min) return state.width >= Number(min[1]);
    const max = /\(max-width:\s*(\d+)px\)/.exec(query);
    if (max) return state.width <= Number(max[1]);
    if (query.includes('prefers-color-scheme: dark')) return state.dark;
    if (query.includes('prefers-color-scheme: light')) return !state.dark;
    if (query.includes('prefers-contrast: more')) return state.contrastMore;
    return false;
  };

  const matchMedia = vi.fn((query: string): MediaQueryList => {
    const listeners = new Set<(e: MediaQueryListEvent) => void>();
    const mql = {
      media: query,
      get matches() {
        return evaluate(query);
      },
      onchange: null,
      addEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.add(l),
      removeEventListener: (_: string, l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
      addListener: (l: (e: MediaQueryListEvent) => void) => listeners.add(l),
      removeListener: (l: (e: MediaQueryListEvent) => void) => listeners.delete(l),
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
    lists.add({ query, listeners, mql });
    return mql;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  Object.defineProperty(window, 'matchMedia', { value: matchMedia, configurable: true, writable: true });

  return {
    setMedia(next: Partial<MediaState>) {
      Object.assign(state, next);
      lists.forEach(({ listeners, query }) =>
        listeners.forEach((l) => l({ matches: evaluate(query), media: query } as MediaQueryListEvent)),
      );
      return state;
    },
    restore() {
      // @ts-expect-error suppression du simulacre (jsdom n'a pas matchMedia)
      delete window.matchMedia;
      vi.unstubAllGlobals();
    },
  };
}
