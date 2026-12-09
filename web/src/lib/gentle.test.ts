import { describe, expect, it } from 'vitest';
import type { LastPerformance, WorkoutSet } from '@shared/types';
import { badgeFor, exerciseOutcome, localSuggestion, nextTargetText, reasonText, targetText } from './coach';
import {
  addSet,
  buildSetsFromTemplate,
  formatHold,
  formatLastPerformance,
  formatSetValue,
  isTimedSet,
  parseTargetDuration,
  templateFromWorkout,
  toggleSetDone,
} from './workoutLogic';

/** Espaces insécables (affichage) → espaces simples pour les comparaisons. */
const sp = (v: string | null | undefined): string => (v ?? '').replace(/[  ]/g, ' ');

let n = 0;
const seqId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
const T = '2026-12-01T10:00:00.000Z';

const timedLast = (durations: number[]): LastPerformance => ({
  workout_id: 'w0',
  date: '2026-11-24T10:00:00.000Z',
  sets: durations.map((d) => ({ reps: null, weight_kg: null, is_warmup: false, duration_s: d })),
});
const repsLast = (reps: number[]): LastPerformance => ({
  workout_id: 'w0',
  date: '2026-11-24T10:00:00.000Z',
  sets: reps.map((r) => ({ reps: r, weight_kg: null, is_warmup: false })),
});

describe('séries au temps (exercices doux)', () => {
  it('lit la durée visée d’une consigne', () => {
    expect(parseTargetDuration('10-30 s')).toBe(10);
    expect(parseTargetDuration('8-12')).toBeNull();
    expect(parseTargetDuration(null)).toBeNull();
  });

  it('formate une durée tenue', () => {
    expect(formatHold(30)).toBe('30 s');
    expect(formatHold(90)).toBe('1 min 30 s');
    expect(formatHold(120)).toBe('2 min');
    expect(formatSetValue({ reps: null, weight_kg: null, duration_s: 45 })).toBe('45 s');
  });

  it('construit des séries au temps sans charge ni répétitions, en reprenant la dernière durée', () => {
    const sets = buildSetsFromTemplate(
      [{ exercise_id: 'FWA_Single_Leg_Stance', sets: 2, reps: '10-30 s', rest_s: 30 }],
      { FWA_Single_Leg_Stance: timedLast([20]) },
      seqId,
    );
    expect(sets).toHaveLength(2);
    for (const s of sets) {
      expect(s).toMatchObject({ reps: null, weight_kg: null, duration_s: 20, target_duration_s: 20 });
      expect(isTimedSet(s)).toBe(true);
    }
    const fresh = buildSetsFromTemplate([{ exercise_id: 'x', sets: 1, reps: '10-30 s', rest_s: 30 }], {}, seqId);
    expect(fresh[0]).toMatchObject({ duration_s: 10, target_duration_s: 10 });
  });

  it('valider une série au temps enregistre la durée et la propose à la suivante', () => {
    const base = (p: Partial<WorkoutSet>): WorkoutSet => ({
      id: seqId(),
      exercise_id: 'x',
      exercise_order: 0,
      set_index: 0,
      reps: null,
      weight_kg: null,
      rest_s: 30,
      done: false,
      is_warmup: false,
      completed_at: null,
      ...p,
    });
    const a = base({ duration_s: 25, target_duration_s: 20 });
    const b = base({ set_index: 1, target_duration_s: 20 });
    const r = toggleSetDone([a, b], a.id, T);
    expect(r.sets[0]).toMatchObject({ done: true, duration_s: 25, reps: null, weight_kg: null });
    expect(r.sets[1]!.duration_s).toBe(25);
    expect(r.restSeconds).toBe(30);
    const added = addSet(r.sets, 0, seqId);
    expect(added[2]).toMatchObject({ duration_s: 25, target_duration_s: 20, done: false });
    expect(templateFromWorkout(added)[0]!.reps).toBe('25 s');
  });

  it('affiche la dernière performance au temps', () => {
    expect(sp(formatLastPerformance(timedLast([30, 30])))).toContain('30 s');
  });
});

describe('coach des exercices doux : jamais de charge', () => {
  it('au temps : +5 s sur la première série sous le maximum', () => {
    const s = localSuggestion({
      exercise_id: 'FWA_Single_Leg_Stance',
      catalog_equipment: 'body only',
      equipment: [],
      last: timedLast([25, 30]),
      reps_text: '10-30 s',
      work_sets: 2,
      measure: 'time',
      loadable: false,
    });
    expect(s).toMatchObject({ change: 'reps', reason: 'add_time', weight_kg: null, durations_s: [30, 30], measure: 'time', loadable: false });
    expect(sp(badgeFor(s).label)).toBe('+5 s');
    expect(sp(targetText(s))).toBe('Tenir 30 s, 30 s');
    expect(sp(nextTargetText(s))).toBe('La prochaine fois : tenir 30 s, 30 s');
    expect(reasonText(s)).not.toMatch(/kg/);
  });

  it('sans charge : +1 rép., puis objectif atteint (même objectif)', () => {
    const s = localSuggestion({ exercise_id: 'FWA_Sit_To_Stand', catalog_equipment: 'body only', equipment: [], last: repsLast([8, 8]), reps_text: '8-12', work_sets: 2, loadable: false });
    expect(s).toMatchObject({ change: 'reps', reason: 'gentle_add_rep', reps: [9, 8], weight_kg: null });
    expect(sp(targetText(s))).toBe('Sans charge × 9, 8');
    const top = localSuggestion({ exercise_id: 'FWA_Sit_To_Stand', catalog_equipment: 'body only', equipment: [], last: repsLast([12, 12]), reps_text: '8-12', work_sets: 2, loadable: false });
    expect(top.change).toBe('same');
    expect(badgeFor(top)).toEqual({ label: 'Même objectif', tone: 'same' });
  });

  it('bilan de séance : progrès en secondes', () => {
    const done = (d: number): WorkoutSet => ({
      id: seqId(),
      exercise_id: 'x',
      exercise_order: 0,
      set_index: 0,
      reps: null,
      weight_kg: null,
      rest_s: 30,
      done: true,
      is_warmup: false,
      completed_at: T,
      duration_s: d,
    });
    const o = exerciseOutcome({
      exercise_id: 'x',
      sets: [done(30), done(30)],
      last: timedLast([25, 25]),
      suggestion: null,
      equipment: [],
      catalog_equipment: 'body only',
      reps_text: '10-30 s',
      workout_id: 'w1',
      date: T,
      measure: 'time',
      loadable: false,
    });
    expect(sp(o.progress)).toBe('+10 s par rapport à la dernière fois');
    expect(o.next?.weight_kg).toBeNull();
    expect(o.next?.measure).toBe('time');
  });
});
