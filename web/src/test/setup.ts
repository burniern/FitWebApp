import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import i18n from '../i18n';
import { installAppearance } from '../app/appearance';
import { resetPreferences } from '../lib/preferences';
import { setUnitChoiceEnabledForTests } from '../lib/units';

// Langue de test : français (langue de référence), pays CH, métrique ; jsdom n'a pas de préférence de thème.
const TEST_PREFS = { locale: 'fr', region: 'CH', timezone: 'Europe/Zurich' } as const;
resetPreferences(TEST_PREFS);
installAppearance();

beforeEach(() => {
  // Les conversions impériales / kJ restent testées même tant que le choix est masqué dans l'interface.
  setUnitChoiceEnabledForTests(true);
  resetPreferences(TEST_PREFS);
});

afterEach(async () => {
  cleanup();
  if (i18n.language !== 'fr') await i18n.changeLanguage('fr');
});

// jsdom : API absentes utilisées par recharts (ResponsiveContainer) et l'assistant.
if (!('ResizeObserver' in globalThis)) {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = ResizeObserverStub;
}
window.scrollTo = () => {};
