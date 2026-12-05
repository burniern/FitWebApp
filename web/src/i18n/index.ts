/**
 * Internationalisation (i18next + react-i18next).
 *
 * - Français = langue de référence, embarqué ; DE/IT/EN chargés à la demande (un fichier par espace de noms).
 * - Langue choisie par les préférences de l'utilisateur, sinon `navigator.languages` (voir `lib/preferences.ts`).
 * - Repli : français (clé absente ou fichier indisponible hors ligne).
 * - Pseudo-langue `en-XA` en développement (`?lng=en-XA` ou Préférences).
 *
 * Utilisation : `const { t } = useTranslation('today'); t('weight.title')` ; hors composant : `i18n.t('common:…')`.
 */
import i18n, { type BackendModule, type ReadCallback } from 'i18next';
import { initReactI18next } from 'react-i18next';
import type { AppLocale } from '@shared/types';
import { NAMESPACES, PSEUDO_LOCALE, type Namespace } from './namespaces';
import { pseudoizeResources } from './pseudo';
import { frResources } from './resources';

export { NAMESPACES, PSEUDO_LOCALE, type Namespace };
export type UiLanguage = AppLocale | typeof PSEUDO_LOCALE;

export const PSEUDO_ENABLED = import.meta.env.DEV;

/** Chargeurs des fichiers non français (un bloc JS par fichier, chargé à la demande). */
const loaders = import.meta.glob<{ default: Record<string, unknown> }>(['../locales/*/*.json', '!../locales/fr/*.json']);

const lazyBackend: BackendModule = {
  type: 'backend',
  init() {},
  read(language: string, namespace: string, callback: ReadCallback) {
    if (language === PSEUDO_LOCALE) {
      callback(null, pseudoizeResources(frResources[namespace as Namespace] ?? {}));
      return;
    }
    const load = loaders[`../locales/${language}/${namespace}.json`];
    if (!load) {
      callback(null, {});
      return;
    }
    load()
      .then((m) => callback(null, m.default))
      .catch((e: unknown) => callback(e instanceof Error ? e : new Error(String(e)), false));
  },
};

void i18n
  .use(lazyBackend)
  .use(initReactI18next)
  .init({
    lng: 'fr',
    fallbackLng: 'fr',
    supportedLngs: ['fr', 'de', 'it', 'en', ...(PSEUDO_ENABLED ? [PSEUDO_LOCALE] : [])],
    load: 'currentOnly',
    ns: [...NAMESPACES],
    defaultNS: 'common',
    fallbackNS: false,
    resources: { fr: frResources },
    partialBundledLanguages: true,
    initAsync: false,
    returnNull: false,
    interpolation: { escapeValue: false }, // React échappe déjà
    react: { useSuspense: false, bindI18n: 'languageChanged loaded' },
  });

/** Dernière langue demandée (la plus récente l'emporte). */
let wantedLanguage: UiLanguage | null = null;

/**
 * Change la langue de l'interface (charge d'abord les fichiers ; `<html lang>` suit).
 * Demandes rapprochées (langue du navigateur au démarrage, puis préférences du serveur) : le chargement d'une
 * langue plus ancienne peut aboutir APRÈS la plus récente (ex. « it » détecté, chargé à la demande, puis « fr »
 * du compte, déjà embarqué) ; on réapplique alors la dernière langue demandée.
 */
export async function setUiLanguage(lang: UiLanguage): Promise<void> {
  wantedLanguage = lang;
  // Compare aussi à la langue EN COURS de chargement : « de » (navigateur) en chargement puis « fr » (préférence
  // serveur, i18n.language valant encore « fr ») ne doit pas être ignoré.
  const pending = (i18n as unknown as { isLanguageChangingTo?: string }).isLanguageChangingTo;
  if ((pending ?? i18n.language) !== lang || i18n.language !== lang) await i18n.changeLanguage(lang);
  for (let i = 0; i < 3 && wantedLanguage && i18n.language !== wantedLanguage; i++) await i18n.changeLanguage(wantedLanguage);
}

i18n.on('languageChanged', (lng) => {
  if (typeof document !== 'undefined') document.documentElement.lang = lng === PSEUDO_LOCALE ? 'en' : lng;
});

export default i18n;

/**
 * Objet de libellés évalué à chaque lecture (langue courante) : migration simple des anciennes constantes
 * `const TEXTS = { … }` → `const TEXTS = lazyTexts(() => ({ titre: i18n.t('ns:clé') }))`.
 * Le composant qui les affiche doit appeler `useTranslation()` pour être re-rendu au changement de langue.
 */
export function lazyTexts<T extends object>(build: () => T): T {
  return new Proxy({} as T, {
    get: (_target, prop) => (build() as Record<string | symbol, unknown>)[prop],
    // `in` et les méthodes de tableau (map, find… testent l'existence de chaque index).
    has: (_target, prop) => prop in (build() as object),
    ownKeys: () => Reflect.ownKeys(build()),
    getOwnPropertyDescriptor: (_t, prop) => ({ enumerable: true, configurable: true, value: (build() as Record<string | symbol, unknown>)[prop] }),
  });
}
