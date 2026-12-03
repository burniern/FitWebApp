import { describe, expect, it } from 'vitest';
import type { GymEquipment } from '@shared/types';
import { addWeight, draftFromEquipment, draftToInput, generateWeights, linkDiff, newDraft, removeWeight } from './gear';

describe('brouillons d’équipement', () => {
  it('haltères : générateur de 2 à 30 kg par 2 kg, ajout / retrait', () => {
    const d = newDraft('dumbbells');
    expect(d.weights).toEqual([2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30]);
    expect(generateWeights(5, 12.5, 2.5)).toEqual([5, 7.5, 10, 12.5]);
    expect(generateWeights(null, 10, 2)).toEqual([]);
    expect(addWeight([2, 4], 3)).toEqual([2, 3, 4]);
    expect(addWeight([2, 4], 4)).toEqual([2, 4]);
    expect(removeWeight([2, 3, 4], 3)).toEqual([2, 4]);
    expect(draftToInput({ ...d, weights: [4, 2] }, 7)).toEqual({ kind: 'dumbbells', mode: 'fixed', weights_kg: [2, 4], location_id: 7, name: 'Haltères' });
    expect(draftToInput({ ...d, weights: [] }, 7)).toBe('Ajoutez au moins un poids d’haltère.');
  });

  it('barre et disques', () => {
    const d = newDraft('barbell');
    const input = draftToInput({ ...d, bar: 15, plates: [{ kg: 10, pairs: 2 }, { kg: null, pairs: null }, { kg: 1.25, pairs: 1 }] }, 1);
    expect(input).toEqual({ kind: 'barbell', bar_kg: 15, plates_kg: [{ kg: 10, pairs: 2 }, { kg: 1.25, pairs: 1 }], location_id: 1, name: 'Barre olympique' });
    expect(draftToInput({ ...d, plates: [{ kg: null, pairs: 2 }] }, 1)).toBe('Indiquez le poids de chaque disque.');
    expect(draftToInput({ ...d, bar: 60 }, 1)).toBe('Poids de la barre : de 0 à 50 kg.');
  });

  it('machine : pas, minimum, maximum, micro-plaque', () => {
    const d = { ...newDraft('machine'), name: 'Presse', machineStep: 7, machineMin: 7, machineMax: 140 };
    expect(draftToInput(d, 2)).toEqual({ kind: 'machine', step_kg: 7, min_kg: 7, max_kg: 140, micro_kg: null, location_id: 2, name: 'Presse' });
    expect(draftToInput({ ...d, machineMax: 5 }, 2)).toBe('Le maximum doit être supérieur ou égal au minimum.');
    expect(draftToInput({ ...d, name: '  ' }, 2)).toBe('Donnez un nom à cet équipement.');
  });

  it('élastiques et poids du corps', () => {
    expect(draftToInput({ ...newDraft('bands'), levels: [' Jaune ', ''] }, 1)).toMatchObject({ kind: 'bands', levels: ['Jaune'] });
    expect(draftToInput(newDraft('bodyweight'), 1)).toMatchObject({ kind: 'bodyweight', added_weights_kg: [] });
  });

  it('reprend un équipement existant', () => {
    const e = {
      id: 4,
      location_id: 1,
      name: 'Haltères maison',
      exercise_ids: [],
      created_at: '',
      updated_at: '',
      kind: 'dumbbells',
      mode: 'fixed',
      weights_kg: [5, 7.5, 10],
    } as GymEquipment;
    expect(draftFromEquipment(e)).toMatchObject({ id: 4, from: 5, to: 10, step: 2.5, weights: [5, 7.5, 10] });
  });

  it('liens machine ↔ exercices à créer / supprimer', () => {
    expect(linkDiff([{ id: 1, exercise_id: 'a' }, { id: 2, exercise_id: 'b' }], ['b', 'c'])).toEqual({ create: ['c'], remove: [1] });
  });
});
