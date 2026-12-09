import { describe, expect, it } from 'vitest';
import { computeMotivation } from './motivation';
import { mergeIndex, mergeLines, readableQuantity, recipeLines, shoppingKey } from './shopping';
import {
  canonicalPseudo,
  challengePeriodProblem,
  challengeStatus,
  challengeValue,
  competitionRanks,
  periodDays,
  pseudoProblem,
} from './social';

describe('pseudo', () => {
  it.each(['Alice', 'bob_42', 'Jean-Luc', 'x.y.z', 'abc', 'A'.repeat(24)])('« %s » accepté', (p) => {
    expect(pseudoProblem(p)).toBeNull();
  });
  it.each([
    ['ab', 'length'],
    ['A'.repeat(25), 'length'],
    ['', 'length'],
    ['jean luc', 'characters'],
    ['-alice', 'characters'],
    ['alice-', 'characters'],
    ['al..ice', 'characters'],
    ['аlice', 'characters'], // « а » cyrillique : homographe refusé
    ['ali​ce', 'characters'], // caractère invisible
    ['<script>', 'characters'],
    ['élodie', 'characters'],
    ['Admin', 'reserved'],
    ['super.admin', 'reserved'],
    ['FitWebApp', 'reserved'],
  ] as const)('« %s » refusé (%s)', (p, problem) => {
    expect(pseudoProblem(p)).toBe(problem);
  });
  it('jamais identique au nom d’utilisateur ni à l’adresse e-mail', () => {
    const account = { username: 'alice.martin', email: 'alice.m@example.org' };
    expect(pseudoProblem('Alice.Martin', account)).toBe('login');
    expect(pseudoProblem('alice.m', account)).toBe('login');
    expect(pseudoProblem('Alice', account)).toBeNull();
  });
  it('forme canonique insensible à la casse, espaces retirés', () => {
    expect(canonicalPseudo('  Alice ')).toBe('alice');
  });
});

describe('défis', () => {
  it('période : ordre, durée maximale, bornes passé / futur', () => {
    const today = '2026-12-09';
    expect(challengePeriodProblem('2026-12-09', '2026-12-31', today)).toBeNull();
    expect(challengePeriodProblem('2026-12-10', '2026-12-09', today)).toBe('order');
    expect(challengePeriodProblem('2026-12-09', '2027-03-11', today)).toBe('too_long');
    expect(challengePeriodProblem('2026-12-01', '2026-12-31', today)).toBe('too_old');
    expect(challengePeriodProblem('2027-04-01', '2027-04-02', today)).toBe('too_far');
    expect(periodDays('2026-12-01', '2026-12-31')).toBe(31);
  });
  it('statut', () => {
    expect(challengeStatus('2026-12-10', '2026-12-20', '2026-12-09')).toBe('upcoming');
    expect(challengeStatus('2026-12-01', '2026-12-20', '2026-12-09')).toBe('running');
    expect(challengeStatus('2026-12-01', '2026-12-08', '2026-12-09')).toBe('finished');
  });
  it('rang « compétition » avec ex aequo', () => {
    expect(competitionRanks([3, 5, 5, 1])).toEqual([3, 1, 1, 4]);
    expect(competitionRanks([])).toEqual([]);
  });
  it('valeur des mesures sur la période (bornes incluses), jamais de donnée de santé', () => {
    const a = {
      workoutDates: ['2026-11-30', '2026-12-01', '2026-12-01', '2026-12-05'],
      cardio: [
        { date: '2026-12-02', duration_s: 1800 },
        { date: '2026-12-05', duration_s: 1259 },
        { date: '2026-12-10', duration_s: 600 },
      ],
      loggedDates: ['2026-12-01', '2026-12-01', '2026-12-03', '2026-11-29'],
    };
    expect(challengeValue('workouts', a, '2026-12-01', '2026-12-07')).toBe(5);
    expect(challengeValue('cardio_minutes', a, '2026-12-01', '2026-12-07')).toBe(50);
    expect(challengeValue('logged_days', a, '2026-12-01', '2026-12-07')).toBe(2);
    expect(challengeValue('active_days', a, '2026-12-01', '2026-12-07')).toBe(3);
  });
});

describe('régularité et badges', () => {
  const base = { workoutDates: [] as string[], cardio: [] as Array<{ date: string; duration_s: number }>, loggedDates: [] as string[] };
  it('aucune activité : tout à zéro, aucun badge', () => {
    const m = computeMotivation({ ...base, today: '2026-12-09' });
    expect(m).toMatchObject({ active_days_7: 0, active_days_28: 0, active_weeks_streak: 0, active_weeks_total: 0, logged_days_total: 0 });
    expect(m.badges.every((b) => !b.earned)).toBe(true);
  });
  it('la semaine en cours sans activité ne casse pas la série (pas de « série perdue »)', () => {
    // 2026-12-09 est un mercredi ; semaines précédentes actives (lundis 30.11, 23.11, 16.11).
    const m = computeMotivation({ ...base, today: '2026-12-09', workoutDates: ['2026-12-03', '2026-11-25', '2026-11-16'] });
    expect(m.active_weeks_streak).toBe(3);
    const withThisWeek = computeMotivation({ ...base, today: '2026-12-09', workoutDates: ['2026-12-07', '2026-12-03', '2026-11-25'] });
    expect(withThisWeek.active_weeks_streak).toBe(3);
    // Une semaine sans activité interrompt la série, mais le total ne diminue jamais.
    const gap = computeMotivation({ ...base, today: '2026-12-09', workoutDates: ['2026-12-07', '2026-11-25', '2026-11-16'] });
    expect(gap.active_weeks_streak).toBe(1);
    expect(gap.active_weeks_total).toBe(3);
  });
  it('jours actifs 7 / 28, badges cumulés, dates futures ignorées', () => {
    const m = computeMotivation({
      today: '2026-12-09',
      workoutDates: ['2026-12-09', '2026-12-08', '2026-12-08', '2026-11-20', '2027-01-01'],
      cardio: [{ date: '2026-12-03', duration_s: 36_000 }],
      loggedDates: Array.from({ length: 8 }, (_, i) => `2026-12-0${i + 1}`),
    });
    expect(m.active_days_7).toBe(3);
    expect(m.active_days_28).toBe(4);
    const earned = m.badges.filter((b) => b.earned).map((b) => b.key);
    expect(earned).toEqual(['first_workout', 'first_cardio', 'cardio_hours_10', 'logged_days_7']);
    expect(m.badges.find((b) => b.key === 'workouts_10')).toMatchObject({ value: 4, target: 10, earned: false });
  });
});

describe('liste de courses', () => {
  it('clé sans casse ni accents', () => {
    expect(shoppingKey('  Crème  fraîche ')).toBe('creme fraiche');
  });
  it('quantités lisibles (kg, l)', () => {
    expect(readableQuantity(1500, 'g')).toEqual({ quantity: 1.5, unit: 'kg' });
    expect(readableQuantity(0.25, 'l')).toEqual({ quantity: 250, unit: 'ml' });
    expect(readableQuantity(3, 'piece')).toEqual({ quantity: 3, unit: 'piece' });
  });
  it('fusion par nom et famille d’unité', () => {
    const lines = [{ label: 'Riz', quantity: 800, unit: 'g' as const }];
    expect(mergeIndex(lines, { label: 'riz', quantity: 0.4, unit: 'kg' })).toBe(0);
    expect(mergeIndex(lines, { label: 'riz', quantity: 2, unit: 'piece' })).toBe(-1);
    expect(mergeLines(lines[0]!, { label: 'riz', quantity: 0.4, unit: 'kg' })).toEqual({ label: 'Riz', quantity: 1.2, unit: 'kg' });
    expect(mergeLines({ label: 'Sel', quantity: null, unit: null }, { label: 'sel', quantity: 5, unit: 'g' })).toEqual({ label: 'Sel', quantity: 5, unit: 'g' });
  });
  it('recette : grammes × portions voulues / portions de la recette, doublons fusionnés', () => {
    const lines = recipeLines(
      [
        { name: 'Riz', quantity_g: 300 },
        { name: 'riz', quantity_g: 100 },
        { name: 'Poulet', quantity_g: 600 },
        { name: '  ', quantity_g: 10 },
      ],
      2,
      4,
    );
    expect(lines).toEqual([
      { label: 'Riz', quantity: 800, unit: 'g' },
      { label: 'Poulet', quantity: 1.2, unit: 'kg' },
    ]);
  });
});
