import { describe, expect, it } from 'vitest';
import {
  defaultPreferences,
  detectLocale,
  detectRegion,
  getPreferences,
  intlLocale,
  nextCustomMealKey,
  normalizeMealShares,
  normalizePreferences,
  setPreferences,
  subscribePreferences,
} from './preferences';

describe('détection', () => {
  it('langue : première langue prise en charge, sinon français', () => {
    expect(detectLocale(['de-CH', 'fr'])).toBe('de');
    expect(detectLocale(['es-ES', 'it-IT'])).toBe('it');
    expect(detectLocale(['pt-BR'])).toBe('fr');
    expect(detectLocale([])).toBe('fr');
  });
  it('pays : première langue qui précise un pays, sinon CH', () => {
    expect(detectRegion(['fr', 'fr-BE'])).toBe('BE');
    expect(detectRegion(['en_us'])).toBe('US');
    expect(detectRegion(['fr'])).toBe('CH');
  });
  it('valeurs par défaut', () => {
    const p = defaultPreferences(['fr-FR']);
    expect(p).toMatchObject({ locale: 'fr', region: 'FR', unit_system: 'metric', energy_unit: 'kcal', theme: 'auto', comfort: false });
    expect(p.meals.map((m) => m.key)).toEqual(['breakfast', 'lunch', 'dinner', 'snack']);
    expect(p.meals.reduce((s, m) => s + m.share, 0)).toBeCloseTo(1, 10);
  });
});

describe('normalisation', () => {
  const base = defaultPreferences(['fr-CH']);
  it('champs invalides ou absents → base', () => {
    const p = normalizePreferences({ locale: 'xx' as never, theme: 'sepia' as never, region: 'be', comfort: true }, base);
    expect(p.locale).toBe('fr');
    expect(p.theme).toBe('auto');
    expect(p.region).toBe('BE');
    expect(p.comfort).toBe(true);
    expect(normalizePreferences(undefined, base)).toBe(base);
  });
  it('étiquette Intl', () => {
    expect(intlLocale({ locale: 'de', region: 'CH' })).toBe('de-CH');
    expect(intlLocale({ locale: 'fr', region: '??' })).toBe('fr-CH');
  });
  it('parts des repas : somme 1, désactivés à 0', () => {
    const m = normalizeMealShares([
      { key: 'breakfast', label: null, enabled: true, share: 30 },
      { key: 'lunch', label: null, enabled: false, share: 50 },
      { key: 'dinner', label: null, enabled: true, share: 30 },
    ]);
    expect(m.map((x) => x.share)).toEqual([0.5, 0, 0.5]);
  });
  it('clé de prise supplémentaire libre', () => {
    expect(nextCustomMealKey(base.meals)).toBe('custom_1');
    expect(nextCustomMealKey([...base.meals, { key: 'custom_1', label: null, enabled: true, share: 0 }])).toBe('custom_2');
  });
});

describe('magasin', () => {
  it('notifie les abonnés et mémorise localement ; ignore un changement identique', () => {
    const seen: string[] = [];
    const off = subscribePreferences((p) => seen.push(p.theme));
    setPreferences({ theme: 'light' });
    setPreferences({ theme: 'light' });
    off();
    expect(seen).toEqual(['light']);
    expect(getPreferences().theme).toBe('light');
    expect(JSON.parse(localStorage.getItem('fitwebapp.preferences') ?? '{}').theme).toBe('light');
  });
});
