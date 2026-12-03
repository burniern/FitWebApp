import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { defaultMeals } from './preferences';
import { defaultMealLabel, mealDestinationLabel, mealLabel, standardMeals } from './meals';

const prefs = (region: string, meals = defaultMeals()) => ({ region, meals });

describe('mealLabel', () => {
  afterEach(async () => {
    await i18n.changeLanguage('fr');
  });

  it('français de Suisse, Belgique, Canada : dîner = midi, souper = soir', () => {
    for (const region of ['CH', 'BE', 'CA']) {
      expect(standardMeals(prefs(region)).map((m) => m.label)).toEqual(['Petit-déjeuner', 'Dîner', 'Souper', 'Collations']);
    }
  });

  it('français de France (et autres pays) : déjeuner = midi, dîner = soir', () => {
    for (const region of ['FR', 'LU', 'US']) {
      expect(standardMeals(prefs(region)).map((m) => m.label)).toEqual(['Petit-déjeuner', 'Déjeuner', 'Dîner', 'Collations']);
    }
  });

  it('libellé personnalisé prioritaire ; vide → défaut', () => {
    const meals = defaultMeals().map((m) => (m.key === 'snack' ? { ...m, label: 'Goûter' } : m.key === 'lunch' ? { ...m, label: '  ' } : m));
    expect(mealLabel('snack', prefs('CH', meals))).toBe('Goûter');
    expect(mealLabel('lunch', prefs('CH', meals))).toBe('Dîner');
  });

  it('prises supplémentaires : « Repas n » sauf nom personnalisé', () => {
    const meals = [...defaultMeals(), { key: 'custom_2' as const, label: null, enabled: true, share: 0 }];
    expect(mealLabel('custom_2', prefs('CH', meals))).toBe('Repas 2');
    expect(mealLabel('custom_3', prefs('CH', [...meals, { key: 'custom_3', label: 'Avant sport', enabled: true, share: 0 }]))).toBe('Avant sport');
  });

  it('destination : « au dîner » (CH), « au déjeuner » (FR), « aux collations », « dans « Goûter » »', () => {
    expect(mealDestinationLabel('lunch', prefs('CH'))).toBe('au dîner');
    expect(mealDestinationLabel('lunch', prefs('FR'))).toBe('au déjeuner');
    expect(mealDestinationLabel('dinner', prefs('CH'))).toBe('au souper');
    expect(mealDestinationLabel('snack', prefs('FR'))).toBe('aux collations');
    const meals = defaultMeals().map((m) => (m.key === 'snack' ? { ...m, label: 'Goûter' } : m));
    expect(mealDestinationLabel('snack', prefs('CH', meals))).toBe('dans « Goûter »');
  });

  it('selon la langue (DE, IT, EN), y compris en Suisse', async () => {
    await i18n.loadLanguages(['de', 'it', 'en']);
    expect(defaultMealLabel('lunch', { region: 'CH', locale: 'de' })).toBe('Mittagessen');
    expect(defaultMealLabel('dinner', { region: 'CH', locale: 'it' })).toBe('Cena');
    expect(defaultMealLabel('breakfast', { region: 'US', locale: 'en' })).toBe('Breakfast');
    expect(defaultMealLabel('custom_1', { region: 'GB', locale: 'en' })).toBe('Meal 1');
    // Langue de l'interface utilisée par défaut.
    await i18n.changeLanguage('de');
    expect(mealLabel('snack', prefs('DE'))).toBe('Zwischenmahlzeiten');
  });
});
