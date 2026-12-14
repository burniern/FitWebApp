/** Espaces de noms i18n (un par domaine). Fichiers : `src/locales/<langue>/<espace>.json`. */
export const NAMESPACES = [
  'common',
  'auth',
  'today',
  'journal',
  'training',
  'coach',
  'progress',
  'profile',
  'batch',
  'admin',
  'legal',
  'errors',
  'server',
  'social',
  'health',
] as const;
export type Namespace = (typeof NAMESPACES)[number];

/** Pseudo-langue de développement : texte allongé de 40 % et accentué pour repérer les chaînes en dur. */
export const PSEUDO_LOCALE = 'en-XA';
