import { describe, expect, it } from 'vitest';
import type { Reminder } from '@shared/types';
import { formatDays, formatTime, groupReminders, toggleDay, validateReminder } from './reminders';

describe('formatDays', () => {
  it('cas usuels', () => {
    expect(formatDays([1, 2, 3, 4, 5, 6, 7])).toBe('Tous les jours');
    expect(formatDays([5, 4, 3, 2, 1])).toBe('En semaine');
    expect(formatDays([6, 7])).toBe('Le week-end');
    expect(formatDays([1, 3, 5])).toBe('Lun, Mer, Ven');
    expect(formatDays([7])).toBe('Dim');
    expect(formatDays([])).toBe('Aucun jour');
  });
});

it('formatTime', () => {
  expect(formatTime('07:30')).toBe('7 h 30');
  expect(formatTime('19:05')).toBe('19 h 05');
});

it('toggleDay garde un tableau trié sans doublon', () => {
  expect(toggleDay([1, 5], 3)).toEqual([1, 3, 5]);
  expect(toggleDay([1, 3, 5], 3)).toEqual([1, 5]);
});

it('groupReminders : ordre Repas, Eau, Séances, Personnalisés et tri par heure', () => {
  const r = (id: number, kind: Reminder['kind'], time: string): Reminder => ({ id, kind, label: `R${id}`, time, days: [1], enabled: true });
  const groups = groupReminders([r(1, 'custom', '08:00'), r(2, 'meal', '19:00'), r(3, 'meal', '12:00'), r(4, 'water', '10:00')]);
  expect(groups.map((g) => g.label)).toEqual(['Repas', 'Eau', 'Personnalisés']);
  expect(groups[0]!.items.map((i) => i.id)).toEqual([3, 2]);
});

it('validateReminder', () => {
  const ok = { kind: 'meal' as const, label: 'Déjeuner', time: '12:00', days: [1], enabled: true };
  expect(validateReminder(ok)).toBeNull();
  expect(validateReminder({ ...ok, label: '  ' })).toBe('Libellé obligatoire.');
  expect(validateReminder({ ...ok, time: '' })).toBe('Heure invalide.');
  expect(validateReminder({ ...ok, days: [] })).toBe('Choisissez au moins un jour.');
});
