/**
 * Jetons de couleur sémantiques (source unique) : utilisés par Tailwind (variables CSS générées par le plugin
 * de `tailwind.config.ts`), par les graphiques (`useThemeColors`), par `<meta name="theme-color">` et par le
 * test de contrastes WCAG (`tokens.test.ts`). Aucune dépendance (importé aussi par la configuration Tailwind).
 *
 * Règles : texte / fond ≥ 4,5:1 ; bordures de contrôles (`border`) / fond ≥ 3:1 ; `divider` est décoratif
 * (séparateurs, contour des cartes) et n'a pas d'exigence. `accent-fill` (#C6FF3D) est un FOND de bouton,
 * toujours accompagné de `on-accent` ; le texte accentué utilise `accent-text` (vert foncé en thème clair).
 */

export const TOKEN_NAMES = [
  'bg',
  'surface',
  'surface-2',
  'border',
  'divider',
  'text',
  'text-muted',
  'accent-fill',
  'accent-text',
  'on-accent',
  'protein',
  'carbs',
  'fat',
  'water',
  'danger',
  'warning',
  'success',
  'focus',
] as const;

export type TokenName = (typeof TOKEN_NAMES)[number];
export type Palette = Record<TokenName, string>;
export type ResolvedTheme = 'light' | 'dark';

/** Thème sombre (historique de l'application). */
export const DARK: Palette = {
  bg: '#0B0D10',
  surface: '#151920',
  'surface-2': '#1E232C',
  border: '#677080',
  divider: '#2A303B',
  text: '#F3F5F7',
  'text-muted': '#9AA3B2',
  'accent-fill': '#C6FF3D',
  'accent-text': '#C6FF3D',
  'on-accent': '#0B0D10',
  protein: '#4FC3F7',
  carbs: '#FFB74D',
  fat: '#F06292',
  water: '#29B6F6',
  danger: '#FF6B70',
  warning: '#FFB74D',
  success: '#4ADE80',
  focus: '#C6FF3D',
};

/** Thème clair : accent conservé en fond, texte accentué et macros foncés pour rester lisibles. */
export const LIGHT: Palette = {
  bg: '#F4F5F7',
  surface: '#FFFFFF',
  'surface-2': '#EBEDF0',
  border: '#7A8290',
  divider: '#D5D9DF',
  text: '#11151A',
  'text-muted': '#4F5866',
  'accent-fill': '#C6FF3D',
  'accent-text': '#3F6212',
  'on-accent': '#0B0D10',
  protein: '#0369A1',
  carbs: '#9A4A07',
  fat: '#BE185D',
  water: '#0E6A8A',
  danger: '#B91C1C',
  warning: '#92400E',
  success: '#166534',
  focus: '#1D4ED8',
};

/** Contraste élevé (mode « grand confort » ou `prefers-contrast: more`) : surcharges des deux thèmes. */
export const DARK_HIGH_CONTRAST: Partial<Palette> = {
  bg: '#000000',
  surface: '#0E1116',
  'surface-2': '#171B22',
  text: '#FFFFFF',
  'text-muted': '#D0D5DD',
  border: '#A3ACBA',
  divider: '#6B7483',
  danger: '#FF8A8E',
};

export const LIGHT_HIGH_CONTRAST: Partial<Palette> = {
  bg: '#FFFFFF',
  surface: '#FFFFFF',
  'surface-2': '#EEF0F3',
  text: '#000000',
  'text-muted': '#2E3540',
  border: '#3F4753',
  divider: '#B4BAC4',
  'accent-text': '#2E4A0B',
  protein: '#035582',
  carbs: '#7A3A05',
  fat: '#9D174D',
  water: '#0A5570',
  danger: '#991B1B',
  warning: '#78350F',
  success: '#14532D',
};

export function palette(theme: ResolvedTheme, highContrast = false): Palette {
  const base = theme === 'light' ? LIGHT : DARK;
  if (!highContrast) return base;
  return { ...base, ...(theme === 'light' ? LIGHT_HIGH_CONTRAST : DARK_HIGH_CONTRAST) };
}

/** '#C6FF3D' → '198 255 61' (format attendu par `rgb(var(--x) / <alpha-value>)`). */
export function hexToChannels(hex: string): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
}

/** Déclarations CSS `--x: r g b` d'une palette (partielle pour les surcharges). */
export function cssVariables(p: Partial<Palette>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, hex] of Object.entries(p)) out[`--${name}`] = hexToChannels(hex);
  return out;
}

// ───────────── Contrastes WCAG 2.x ─────────────

function channel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToChannels(hex).split(' ').map(Number) as [number, number, number];
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
