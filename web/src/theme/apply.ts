/**
 * Application du thème au document : `data-theme` (clair/sombre résolu), `data-contrast` (contraste élevé),
 * `data-comfort` (grand confort), `color-scheme`, `<meta name="theme-color">` (barre d'état / barre d'onglets).
 */
import type { ThemePreference } from '@shared/types';
import { palette, type ResolvedTheme } from './tokens';

const DARK_QUERY = '(prefers-color-scheme: dark)';
const LIGHT_QUERY = '(prefers-color-scheme: light)';
const CONTRAST_QUERY = '(prefers-contrast: more)';

function matches(query: string): boolean | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia(query).matches;
}

/** Préférence système : sombre par défaut si inconnue (historique de l'application). */
export function systemTheme(): ResolvedTheme {
  if (matches(LIGHT_QUERY)) return 'light';
  if (matches(DARK_QUERY)) return 'dark';
  return 'dark';
}

export function resolveTheme(pref: ThemePreference, system: ResolvedTheme = systemTheme()): ResolvedTheme {
  return pref === 'auto' ? system : pref;
}

export interface AppearanceState {
  theme: ResolvedTheme;
  highContrast: boolean;
  comfort: boolean;
}

export function computeAppearance(pref: ThemePreference, comfort: boolean): AppearanceState {
  return { theme: resolveTheme(pref), highContrast: comfort || matches(CONTRAST_QUERY) === true, comfort };
}

function setMeta(name: string, content: string): void {
  // Les balises initiales (index.html) dépendent de `prefers-color-scheme` : remplacées par une seule, sans média.
  const all = document.head.querySelectorAll<HTMLMetaElement>(`meta[name="${name}"]`);
  all.forEach((m, i) => i > 0 && m.remove());
  let el = all[0] ?? null;
  el?.removeAttribute('media');
  if (!el) {
    el = document.createElement('meta');
    el.name = name;
    document.head.appendChild(el);
  }
  el.content = content;
}

export function applyAppearance(state: AppearanceState, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = state.theme;
  if (state.highContrast) root.dataset.contrast = 'more';
  else delete root.dataset.contrast;
  root.dataset.comfort = state.comfort ? 'true' : 'false';
  root.style.colorScheme = state.theme;
  const bg = palette(state.theme, state.highContrast).bg;
  setMeta('theme-color', bg);
  setMeta('color-scheme', state.theme === 'dark' ? 'dark light' : 'light dark');
}

/** Rappelle `onChange` quand la préférence système (thème ou contraste) change. */
export function watchSystemAppearance(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const lists = [DARK_QUERY, CONTRAST_QUERY].map((q) => window.matchMedia(q));
  lists.forEach((l) => l.addEventListener?.('change', onChange));
  return () => lists.forEach((l) => l.removeEventListener?.('change', onChange));
}
