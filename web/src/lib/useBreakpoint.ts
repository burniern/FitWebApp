import { useSyncExternalStore } from 'react';

/**
 * Points de rupture de la coquille (identiques à Tailwind `sm` = 640 px et `lg` = 1024 px) :
 * - `mobile`  (< 640 px)       : barre de navigation basse, feuilles depuis le bas ;
 * - `tablet`  (640–1023 px)    : rail de navigation (80 px), dialogues centrés ;
 * - `desktop` (≥ 1024 px)      : barre latérale (240 px), dialogues centrés.
 */
export type Breakpoint = 'mobile' | 'tablet' | 'desktop';

export const TABLET_QUERY = '(min-width: 640px)';
export const DESKTOP_QUERY = '(min-width: 1024px)';

function mql(query: string): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
}

export function currentBreakpoint(): Breakpoint {
  if (mql(DESKTOP_QUERY)?.matches) return 'desktop';
  if (mql(TABLET_QUERY)?.matches) return 'tablet';
  return 'mobile';
}

function subscribe(cb: () => void): () => void {
  const lists = [mql(TABLET_QUERY), mql(DESKTOP_QUERY)].filter((l): l is MediaQueryList => l !== null);
  lists.forEach((l) => l.addEventListener?.('change', cb));
  return () => lists.forEach((l) => l.removeEventListener?.('change', cb));
}

export function useBreakpoint(): Breakpoint {
  return useSyncExternalStore(subscribe, currentBreakpoint, () => 'mobile');
}
