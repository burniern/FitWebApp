import { describe, expect, it } from 'vitest';
import {
  FAST_PRESETS,
  addDays,
  averageFactor,
  clampFactor,
  fastProgress,
  fastStreak,
  isInTarget,
  isoWeekday,
  mealSignature,
  photoLabelKey,
  reviewInsights,
  usualMeal,
  weekStart,
  type ReviewFacts,
} from './nutritionPlus';

const item = (food_id: number | null, name = 'x') => ({ food_id, name });

describe('dates de la semaine', () => {
  it('semaine du lundi au dimanche', () => {
    expect(isoWeekday('2026-12-07')).toBe(1); // lundi
    expect(isoWeekday('2026-12-13')).toBe(7); // dimanche
    expect(weekStart('2026-12-13')).toBe('2026-12-07');
    expect(weekStart('2026-12-07')).toBe('2026-12-07');
    expect(weekStart('2027-01-01')).toBe('2026-12-28'); // à cheval sur deux années
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30'); // passage à l'heure d'été sans effet
  });
});

describe('repas habituels', () => {
  it('signature indépendante de l’ordre et des quantités, aliment de référence ou nom replié', () => {
    expect(mealSignature([item(2), item(1)])).toBe(mealSignature([item(1), item(2), item(1)]));
    expect(mealSignature([item(null, 'Café crème')])).toBe(mealSignature([item(null, 'cafe  CRÈME')]));
    expect(mealSignature([item(1)])).not.toBe(mealSignature([item(1), item(2)]));
  });

  it('au moins 3 jours avec le même ensemble ; le plus fréquent, puis le plus récent', () => {
    const days = [
      { date: '2026-12-01', items: [item(1), item(2)] },
      { date: '2026-12-02', items: [item(2), item(1)] },
      { date: '2026-12-03', items: [item(3)] },
      { date: '2026-12-04', items: [item(1), item(2)] },
      { date: '2026-12-05', items: [item(3)] },
    ];
    expect(usualMeal(days)).toEqual({ date: '2026-12-04', occurrences: 3 });
    expect(usualMeal(days.slice(0, 3))).toBeNull();
    // Égalité : la signature la plus récente l'emporte.
    const tie = [...days, { date: '2026-12-06', items: [item(3)] }];
    expect(usualMeal(tie)).toEqual({ date: '2026-12-06', occurrences: 3 });
    expect(usualMeal([{ date: '2026-12-01', items: [] }])).toBeNull();
  });
});

describe('bilan hebdomadaire', () => {
  const facts = (o: Partial<ReviewFacts> = {}): ReviewFacts => ({
    daysElapsed: 7,
    loggedDays: 7,
    inTargetDays: 5,
    daysWithTarget: 7,
    avgKcal: 2000,
    avgTargetKcal: 2050,
    avgProtein: 120,
    avgTargetProtein: 125,
    avgWaterMl: 2600,
    targetWaterMl: 2500,
    sessions: 3,
    weightChangeKg: -0.3,
    ...o,
  });

  it('dans la cible : ±10 % de l’objectif', () => {
    expect(isInTarget(2200, 2000)).toBe(true);
    expect(isInTarget(2201, 2000)).toBe(false);
    expect(isInTarget(1800, 2000)).toBe(true);
    expect(isInTarget(1000, null)).toBeNull();
  });

  it('au plus 3 constats, positifs d’abord', () => {
    const out = reviewInsights(facts());
    expect(out).toHaveLength(3);
    expect(out.every((i) => i.tone === 'positive')).toBe(true);
    expect(out[0]!.key).toBe('logging_full');
  });

  it('une seule piste, formulée sans culpabiliser, après deux points positifs', () => {
    const out = reviewInsights(facts({ avgProtein: 60, inTargetDays: 1, avgKcal: 2600, avgWaterMl: 1000 }));
    expect(out.map((i) => i.tone)).toEqual(['positive', 'positive', 'tip']);
    expect(out.filter((i) => i.tone === 'tip')).toHaveLength(1);
    expect(out[2]!.key).toBe('energy_above');
    expect(out[2]!.params).toEqual({ kcal: 550 });
  });

  it('semaine sans saisie : un seul constat neutre', () => {
    expect(reviewInsights(facts({ loggedDays: 0 }))).toEqual([{ key: 'logging_none', tone: 'neutral', params: {} }]);
  });

  it('saisie partielle : encouragement, poids en information neutre', () => {
    const out = reviewInsights(
      facts({ loggedDays: 2, inTargetDays: 0, daysWithTarget: 2, avgKcal: 2000, sessions: 0, avgWaterMl: 2000 }),
    );
    expect(out.map((i) => i.key)).toEqual(['protein_good', 'logging_some', 'weight_change']);
  });
});

describe('jeûne', () => {
  it('préréglages', () => {
    expect(FAST_PRESETS['16:8']).toBe(960);
    expect(FAST_PRESETS['12:12']).toBe(720);
  });

  it('progression calculée à partir des horodatages', () => {
    const start = '2026-12-08T20:00:00.000Z';
    const p = fastProgress(start, 960, Date.parse('2026-12-09T04:00:00.000Z'));
    expect(p.elapsedMinutes).toBe(480);
    expect(p.remainingMinutes).toBe(480);
    expect(p.ratio).toBe(0.5);
    expect(p.reached).toBe(false);
    expect(new Date(p.endsAt).toISOString()).toBe('2026-12-09T12:00:00.000Z');
    const done = fastProgress(start, 960, Date.parse('2026-12-10T00:00:00.000Z'), '2026-12-09T13:00:00.000Z');
    expect(done.reached).toBe(true);
    expect(done.ratio).toBe(1);
    expect(done.elapsedMinutes).toBe(1020);
  });

  it('série : jours consécutifs jusqu’à aujourd’hui ou hier', () => {
    expect(fastStreak(['2026-12-06', '2026-12-07', '2026-12-08'], '2026-12-08')).toBe(3);
    expect(fastStreak(['2026-12-06', '2026-12-07'], '2026-12-08')).toBe(2);
    expect(fastStreak(['2026-12-05', '2026-12-07'], '2026-12-08')).toBe(1);
    expect(fastStreak(['2026-12-05'], '2026-12-08')).toBe(0);
  });
});

describe('mémoire des corrections photo', () => {
  it('clé de libellé repliée', () => {
    expect(photoLabelKey('Riz basmati, cuit')).toBe('riz basmati cuit');
    expect(photoLabelKey('  RIZ  Basmati – cuit ')).toBe('riz basmati cuit');
    expect(photoLabelKey('Crème brûlée')).toBe('creme brulee');
  });

  it('facteur borné et moyenne glissante', () => {
    expect(clampFactor(10)).toBe(4);
    expect(clampFactor(0)).toBe(1);
    expect(clampFactor(Number.NaN)).toBe(1);
    expect(averageFactor(1.5, 1, 2.5)).toBe(2);
    expect(averageFactor(1, 0, 0.5)).toBe(0.5);
  });
});
