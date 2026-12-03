/**
 * Branche les préférences sur l'application : thème, contraste et confort (document), langue (i18next),
 * locale des formats et unités. Appelé une fois au démarrage (`main.tsx`, et `test/setup.ts`).
 */
import type { UserPreferences } from '@shared/types';
import i18n, { PSEUDO_ENABLED, PSEUDO_LOCALE, setUiLanguage } from '../i18n';
import { setFormatLocale } from '../lib/format';
import { getPreferences, intlLocale, subscribePreferences } from '../lib/preferences';
import { setUnitPreferences, unitPreferencesOf } from '../lib/units';
import { applyAppearance, computeAppearance, watchSystemAppearance } from '../theme/apply';

const PSEUDO_KEY = 'fitwebapp.pseudo';

/** Pseudo-langue de développement active (`?lng=en-XA` ou case des Préférences). */
export function isPseudoLocale(): boolean {
  if (!PSEUDO_ENABLED) return false;
  try {
    return localStorage.getItem(PSEUDO_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPseudoLocale(on: boolean): void {
  if (!PSEUDO_ENABLED) return;
  try {
    if (on) localStorage.setItem(PSEUDO_KEY, '1');
    else localStorage.removeItem(PSEUDO_KEY);
  } catch {
    /* ignoré */
  }
  applyLanguage(getPreferences());
}

function applyLanguage(p: UserPreferences): void {
  const lang = isPseudoLocale() ? PSEUDO_LOCALE : p.locale;
  setFormatLocale(lang === PSEUDO_LOCALE ? `en-${p.region}` : intlLocale(p));
  void setUiLanguage(lang);
}

export function applyPreferences(p: UserPreferences): void {
  applyLanguage(p);
  setUnitPreferences(unitPreferencesOf(p));
  if (typeof document !== 'undefined') applyAppearance(computeAppearance(p.theme, p.comfort));
}

let installed = false;

/** Applique les préférences courantes et suit leurs changements (et ceux du système). */
export function installAppearance(): void {
  if (installed) return;
  installed = true;
  if (PSEUDO_ENABLED && typeof location !== 'undefined') {
    const lng = new URLSearchParams(location.search).get('lng');
    if (lng === PSEUDO_LOCALE) setPseudoLocale(true);
    else if (lng) setPseudoLocale(false);
  }
  applyPreferences(getPreferences());
  subscribePreferences((p) => applyPreferences(p));
  watchSystemAppearance(() => applyPreferences(getPreferences()));
}

export { i18n };
