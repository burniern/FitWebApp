import { describe, expect, it } from 'vitest';
import { normalizeVoiceText, parseVoice, wordsToNumbers } from './voice';

describe('wordsToNumbers', () => {
  it.each([
    ['fr', 'trois séries de dix pompes', '3 séries de 10 pompes'],
    ['fr', 'vingt et un', '21'],
    ['fr', 'vingt-cinq', '25'],
    ['fr', 'quatre-vingt-dix', '90'],
    ['fr', 'deux cents grammes', '200 grammes'],
    ['fr', 'soixante-dix', '70'],
    ['de', 'fünfundzwanzig', '25'],
    ['de', 'zweihundert gramm', '200 gramm'],
    ['de', 'drei sätze', '3 sätze'],
    ['it', 'venticinque', '25'],
    ['it', 'ventotto', '28'],
    ['it', 'duecento grammi', '200 grammi'],
    ['en', 'twenty five', '25'],
    ['en', 'two hundred and fifty grams', '250 grams'],
    ['en', 'a banana', '1 banana'],
  ] as const)('%s : « %s » → « %s »', (locale, input, expected) => {
    expect(wordsToNumbers(input, locale)).toBe(expected);
  });
});

describe('normalizeVoiceText', () => {
  it('minuscules, virgule décimale, chiffres collés, ponctuation', () => {
    expect(normalizeVoiceText('  1,5 L de LAIT ! ')).toBe('1.5 l de lait');
    expect(normalizeVoiceText('200g de riz.')).toBe('200 g de riz');
    expect(normalizeVoiceText('3x10 Squats')).toBe('3 x 10 squats');
    expect(normalizeVoiceText('l’eau')).toBe("l'eau");
  });
  it('longueur bornée (200 caractères)', () => {
    expect(normalizeVoiceText('a'.repeat(500)).length).toBe(200);
  });
});

describe('parseVoice — aliments', () => {
  it('français de France : « déjeuner » = midi', () => {
    expect(parseVoice('200 g de riz au déjeuner', 'fr', 'FR')).toEqual({ kind: 'food', query: 'riz', quantity: 200, unit: 'g', meal: 'lunch' });
  });
  it('français de Suisse : déjeuner (matin), dîner (midi), souper (soir)', () => {
    expect(parseVoice('200 g de riz au déjeuner', 'fr', 'CH')).toMatchObject({ meal: 'breakfast' });
    expect(parseVoice('150 grammes de poulet au dîner', 'fr', 'CH')).toMatchObject({ query: 'poulet', quantity: 150, meal: 'lunch' });
    expect(parseVoice('une pomme au souper', 'fr', 'CH')).toEqual({ kind: 'food', query: 'pomme', quantity: 1, unit: 'piece', meal: 'dinner' });
    expect(parseVoice('un yaourt au petit-déjeuner', 'fr', 'CH')).toMatchObject({ query: 'yaourt', unit: 'piece', meal: 'breakfast' });
  });
  it('volumes : cl, dl, l → ml ; kg → g', () => {
    expect(parseVoice("2 dl de lait", 'fr', 'CH')).toMatchObject({ query: 'lait', quantity: 200, unit: 'ml', meal: null });
    expect(parseVoice("1,5 l d'eau", 'fr')).toMatchObject({ query: 'eau', quantity: 1500, unit: 'ml' });
    expect(parseVoice('25 cl de jus d’orange', 'fr')).toMatchObject({ query: "jus d'orange", quantity: 250, unit: 'ml' });
    expect(parseVoice('1 kg de pommes de terre', 'fr')).toMatchObject({ query: 'pommes de terre', quantity: 1000, unit: 'g' });
  });
  it('allemand', () => {
    expect(parseVoice('200 Gramm Reis zum Mittagessen', 'de', 'CH')).toEqual({ kind: 'food', query: 'reis', quantity: 200, unit: 'g', meal: 'lunch' });
    expect(parseVoice('zwei Äpfel zum Zvieri', 'de', 'CH')).toMatchObject({ query: 'äpfel', quantity: 2, unit: 'piece', meal: 'snack' });
    expect(parseVoice('3 dl Milch zum Frühstück', 'de')).toMatchObject({ query: 'milch', quantity: 300, unit: 'ml', meal: 'breakfast' });
  });
  it('italien', () => {
    expect(parseVoice('una banana a colazione', 'it')).toEqual({ kind: 'food', query: 'banana', quantity: 1, unit: 'piece', meal: 'breakfast' });
    expect(parseVoice('duecento grammi di pasta per pranzo', 'it')).toMatchObject({ query: 'pasta', quantity: 200, unit: 'g', meal: 'lunch' });
    expect(parseVoice('100 g di riso a cena', 'it')).toMatchObject({ query: 'riso', meal: 'dinner' });
  });
  it('anglais : onces et livres converties en grammes', () => {
    expect(parseVoice('8 oz of chicken for dinner', 'en')).toEqual({ kind: 'food', query: 'chicken', quantity: 226.8, unit: 'g', meal: 'dinner' });
    expect(parseVoice('a banana for breakfast', 'en')).toMatchObject({ query: 'banana', quantity: 1, unit: 'piece', meal: 'breakfast' });
    expect(parseVoice('250 ml of milk at lunch', 'en')).toMatchObject({ query: 'milk', quantity: 250, unit: 'ml', meal: 'lunch' });
  });
});

describe('parseVoice — exercices', () => {
  it('séries × répétitions (4 langues)', () => {
    expect(parseVoice('3 séries de 10 pompes', 'fr')).toEqual({ kind: 'exercise', query: 'pompes', sets: 3, reps: 10, duration_s: null, weight_kg: null });
    expect(parseVoice('trois séries de douze répétitions de squats', 'fr')).toMatchObject({ query: 'squats', sets: 3, reps: 12 });
    expect(parseVoice('2 Sätze 12 Wiederholungen Kniebeugen mit 40 kg', 'de')).toEqual({
      kind: 'exercise',
      query: 'kniebeugen',
      sets: 2,
      reps: 12,
      duration_s: null,
      weight_kg: 40,
    });
    expect(parseVoice('4 serie da 8 trazioni', 'it')).toMatchObject({ query: 'trazioni', sets: 4, reps: 8 });
    expect(parseVoice('3 sets of 10 push-ups', 'en')).toMatchObject({ query: 'push-ups', sets: 3, reps: 10 });
  });
  it('notation « 3 x 10 », « 3 fois 10 »', () => {
    expect(parseVoice('3x10 squats à 60 kg', 'fr')).toMatchObject({ query: 'squats', sets: 3, reps: 10, weight_kg: 60 });
    expect(parseVoice('3 fois 15 abdos', 'fr')).toMatchObject({ query: 'abdos', sets: 3, reps: 15 });
    expect(parseVoice('5 x 5 bench press at 135 lb', 'en')).toMatchObject({ query: 'bench press', sets: 5, reps: 5, weight_kg: 61.23 });
  });
  it('exercice au poids du corps sans « séries »', () => {
    expect(parseVoice('10 pompes', 'fr')).toMatchObject({ kind: 'exercise', query: 'pompes', sets: 1, reps: 10 });
    expect(parseVoice('20 Liegestütze', 'de')).toMatchObject({ kind: 'exercise', sets: 1, reps: 20 });
  });
  it('durée : secondes et minutes', () => {
    expect(parseVoice('30 secondes de gainage', 'fr')).toEqual({ kind: 'exercise', query: 'gainage', sets: 1, reps: null, duration_s: 30, weight_kg: null });
    expect(parseVoice('3 séries de 45 secondes de planche', 'fr')).toMatchObject({ sets: 3, duration_s: 45, query: 'planche' });
    expect(parseVoice('2 minutes plank', 'en')).toMatchObject({ duration_s: 120, query: 'plank' });
  });
});

describe('parseVoice — refus prudents', () => {
  it.each([
    ['', 'fr'],
    ['bonjour', 'fr'],
    ['riz au déjeuner', 'fr'],
    ['200 g', 'fr'],
    ['99999 kg de riz', 'fr'],
    ['80 séries de 10 pompes', 'fr'],
  ] as const)('« %s » → unknown', (text, locale) => {
    expect(parseVoice(text, locale).kind).toBe('unknown');
  });
  it('« 200 g de riz » reste un aliment, jamais un exercice', () => {
    expect(parseVoice('200 g de riz', 'fr').kind).toBe('food');
  });
});
