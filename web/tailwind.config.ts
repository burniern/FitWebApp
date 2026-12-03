import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';
import { cssVariables, DARK, DARK_HIGH_CONTRAST, LIGHT, LIGHT_HIGH_CONTRAST } from './src/theme/tokens';

/** Couleur Tailwind reliée à une variable CSS (canaux RGB) : supporte l'opacité (`bg-accent/15`). */
const v = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

/**
 * Échelle typographique en rem × `--text-scale` (1 ; 1,25 en mode « grand confort »).
 * La racine vaut 17 px (Dynamic Type sur iOS : `-apple-system-body`), le corps (`text-base`) aussi.
 */
const fs = (rem: number, lineHeight: string) =>
  [`calc(${rem}rem * var(--text-scale))`, { lineHeight }] as [string, { lineHeight: string }];

/** Design system FitWebApp — jetons sémantiques (thèmes clair, sombre, contraste élevé), accent vert-lime. */
const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: v('bg'),
        surface: v('surface'),
        surface2: v('surface-2'),
        border: v('border'),
        divider: v('divider'),
        text: v('text'),
        muted: v('text-muted'),
        // `text-accent`, `border-accent`, `bg-accent/10` : accent « premier plan » (vert foncé en clair).
        // `bg-accent-fill` + `text-on-accent` : bouton principal (#C6FF3D dans les deux thèmes).
        accent: { DEFAULT: v('accent-text'), fill: v('accent-fill') },
        'on-accent': v('on-accent'),
        protein: v('protein'),
        carbs: v('carbs'),
        fat: v('fat'),
        water: v('water'),
        danger: v('danger'),
        warning: v('warning'),
        success: v('success'),
        focus: v('focus'),
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      fontSize: {
        // Libellés de la barre d'onglets uniquement (équivalent des 10–11 pt d'iOS, mais en rem).
        '2xs': fs(0.75, '1.2'),
        xs: fs(0.8125, '1.35'),
        sm: fs(0.9, '1.4'),
        base: fs(1, '1.45'),
        lg: fs(1.125, '1.4'),
        xl: fs(1.25, '1.35'),
        '2xl': fs(1.5, '1.25'),
        '3xl': fs(1.875, '1.2'),
        '4xl': fs(2.25, '1.1'),
        '5xl': fs(3, '1.05'),
        '6xl': fs(3.75, '1'),
      },
      // Cibles tactiles : 48 px (56–64 px en mode confort, voir styles.css).
      minHeight: { touch: 'var(--touch-min)', 'touch-lg': 'var(--touch-lg)', nav: '64px' },
      minWidth: { touch: 'var(--touch-min)' },
      spacing: {
        'safe-top': 'env(safe-area-inset-top)',
        'safe-bottom': 'env(safe-area-inset-bottom)',
        nav: '64px',
        rail: '80px',
        sidebar: '240px',
      },
      maxWidth: { content: '42rem', wide: '1280px', dialog: '560px' },
      borderRadius: { xl: '0.875rem', '2xl': '1.25rem' },
      keyframes: {
        'sheet-up': { from: { transform: 'translateY(100%)' }, to: { transform: 'translateY(0)' } },
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'dialog-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'toast-in': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
      },
      animation: {
        'sheet-up': 'sheet-up 220ms cubic-bezier(0.32, 0.72, 0, 1)',
        'fade-in': 'fade-in 150ms ease-out',
        'dialog-in': 'dialog-in 160ms ease-out',
        'toast-in': 'toast-in 180ms ease-out',
      },
    },
  },
  plugins: [
    // Variables CSS des thèmes générées depuis src/theme/tokens.ts (source unique, testée).
    plugin(({ addBase }) => {
      addBase({
        ':root, [data-theme="dark"]': { ...cssVariables(DARK), 'color-scheme': 'dark' },
        // Avant le démarrage de JavaScript : suit le système.
        '@media (prefers-color-scheme: light)': {
          ':root:not([data-theme])': { ...cssVariables(LIGHT), 'color-scheme': 'light' },
        },
        '[data-theme="light"]': { ...cssVariables(LIGHT), 'color-scheme': 'light' },
        '[data-theme="dark"][data-contrast="more"]': cssVariables(DARK_HIGH_CONTRAST),
        '[data-theme="light"][data-contrast="more"]': cssVariables(LIGHT_HIGH_CONTRAST),
      });
    }),
  ],
};

export default config;
