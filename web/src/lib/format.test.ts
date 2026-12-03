import { afterEach, describe, expect, it } from 'vitest';
import { setUnitPreferences } from './units';
import {
  addDaysISO,
  formatDate,
  formatDateWithYear,
  formatDuration,
  formatDurationText,
  formatList,
  formatQuantity,
  formatCm,
  setFormatLocale,
  formatGrams,
  formatKcal,
  formatKg,
  formatMl,
  formatNumber,
  formatRelativeDay,
  formatTime,
  parseDecimal,
  parseISODate,
  todayISO,
} from './format';

const NBSP = ' ';
// Séparateur de milliers fr-CH tel que fourni par l'ICU de l'environnement.
const GROUP = new Intl.NumberFormat('fr-CH').formatToParts(1234).find((p) => p.type === 'group')?.value ?? '';

describe('formatNumber', () => {
  it('utilise la virgule décimale fr-CH', () => {
    expect(formatNumber(72.5)).toBe('72,5');
    expect(formatNumber(72.46, 1)).toBe('72,5');
    expect(formatNumber(72)).toBe('72');
  });
  it('sépare les milliers', () => {
    expect(formatNumber(1850)).toBe(`1${GROUP}850`);
  });
  it('gère les valeurs non finies et -0', () => {
    expect(formatNumber(Number.NaN)).toBe('–');
    expect(formatNumber(-0.01)).toBe('0');
  });
});

describe('formateurs d’unités', () => {
  it('kcal arrondies à l’unité', () => {
    expect(formatKcal(1849.6)).toBe(`1${GROUP}850${NBSP}kcal`);
  });
  it('grammes, kilogrammes, millilitres', () => {
    expect(formatGrams(12.54)).toBe(`12,5${NBSP}g`);
    expect(formatKg(72.5)).toBe(`72,5${NBSP}kg`);
    expect(formatMl(250)).toBe(`250${NBSP}ml`);
  });
  it('valeur absente', () => {
    expect(formatGrams(null)).toBe(`–${NBSP}g`);
  });
});

describe('parseDecimal', () => {
  it.each([
    ['72,5', 72.5],
    ['72.5', 72.5],
    [' 72 ', 72],
    ['0,25', 0.25],
    [',5', 0.5],
    ['72,', 72],
    ["1'234,5", 1234.5],
    ['1 234', 1234],
    ['-3,5', -3.5],
  ])('« %s » → %s', (input, expected) => {
    expect(parseDecimal(input)).toBe(expected);
  });
  it.each(['', '   ', 'abc', '7,2,5', '1.2.3', '12kg', null, undefined])('rejette %s', (input) => {
    expect(parseDecimal(input)).toBeNull();
  });
});

describe('dates', () => {
  it('todayISO utilise l’heure de l’appareil si on le demande', () => {
    expect(todayISO(new Date(2025, 11, 1, 23, 59), null)).toBe('2025-12-01');
    expect(todayISO(new Date(2025, 0, 5, 0, 1), null)).toBe('2025-01-05');
  });
  it('todayISO suit le fuseau de l’utilisateur (comme le serveur)', () => {
    const instant = new Date('2026-03-01T03:30:00Z'); // 04:30 à Zurich, 22:30 la veille à New York
    expect(todayISO(instant, 'Europe/Zurich')).toBe('2026-03-01');
    expect(todayISO(instant, 'America/New_York')).toBe('2026-02-28');
    expect(todayISO(instant, 'Pacific/Auckland')).toBe('2026-03-01');
    // Fuseau inconnu : heure de l'appareil.
    expect(todayISO(new Date(2025, 11, 1, 23, 59), 'Mars/Olympus')).toBe('2025-12-01');
  });
  it('parseISODate renvoie minuit local', () => {
    const d = parseISODate('2025-12-01');
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2025, 11, 1, 0]);
  });
  it('addDaysISO traverse les mois et années', () => {
    expect(addDaysISO('2025-12-31', 1)).toBe('2026-01-01');
    expect(addDaysISO('2025-03-01', -1)).toBe('2025-02-28');
  });
  it('formatDate : « lundi 1 décembre »', () => {
    expect(formatDate('2025-12-01')).toBe('lundi 1 décembre');
    expect(formatDate(new Date(2025, 11, 1))).toBe('lundi 1 décembre');
    expect(formatDateWithYear('2025-12-01')).toBe('lundi 1 décembre 2025');
  });
  it('formatTime : « 08:05 »', () => {
    // Fuseau de l'utilisateur (Europe/Zurich dans les tests), indépendamment de celui de l'appareil.
    expect(formatTime('2025-12-01T07:05:00Z')).toBe('08:05');
  });
  it('formatRelativeDay', () => {
    expect(formatRelativeDay('2025-12-01', '2025-12-01')).toBe("Aujourd'hui");
    expect(formatRelativeDay('2025-11-30', '2025-12-01')).toBe('Hier');
    expect(formatRelativeDay('2025-12-02', '2025-12-01')).toBe('Demain');
    expect(formatRelativeDay('2025-11-24', '2025-12-01')).toBe('lundi 24 novembre');
  });
  it('formatDuration', () => {
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3723)).toBe('1:02:03');
  });
});

describe('unités et locale (phase 12)', () => {
  afterEach(() => {
    setUnitPreferences({ system: 'metric', energy: 'kcal' });
    setFormatLocale('fr-CH');
  });

  it('impérial : lb, in, fl oz, taille en ft + in ; kJ', () => {
    setUnitPreferences({ system: 'imperial', energy: 'kj' });
    expect(formatKg(72.5)).toBe(`159,8${NBSP}lb`);
    expect(formatCm(100)).toBe(`39,4${NBSP}in`);
    expect(formatMl(250)).toBe(`8,5${NBSP}fl oz`);
    expect(formatQuantity('height', 180)).toBe(`5${NBSP}ft 11${NBSP}in`);
    expect(formatKcal(2000)).toBe(`8${GROUP}368${NBSP}kJ`);
    expect(formatGrams(12.5)).toBe(`12,5${NBSP}g`);
  });

  it('locale : nombres, listes, durées', () => {
    setFormatLocale('en-GB');
    expect(formatNumber(1234.5)).toBe('1,234.5');
    expect(formatList(['a', 'b', 'c'])).toBe('a, b and c');
    setFormatLocale('fr-CH');
    expect(formatList(['pommes', 'poires', 'kiwis'])).toBe('pommes, poires et kiwis');
    expect(formatDurationText(3900)).toMatch(/^1\sh 5\smin$/);
    expect(formatDurationText(45)).toMatch(/^45\ss$/);
  });
});
