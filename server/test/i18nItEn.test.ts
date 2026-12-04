import { describe, expect, it } from 'vitest';
import { MESSAGE_KEYS, t } from '../src/services/i18n';

/** Clés dont le texte est volontairement identique au français (nom propre, terme fixe). */
const SAME_AS_FR = new Set(['push.test.title', 'push.batch.failed.title']);
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe.each(['it', 'en'] as const)('catalogue serveur %s', (lang) => {
  it('toutes les clés sont traduites (aucun repli sur le français)', () => {
    for (const key of MESSAGE_KEYS) {
      if (SAME_AS_FR.has(key)) continue;
      expect(t(lang, key), `${lang}:${key}`).not.toBe(t('fr', key));
    }
  });

  it('mêmes paramètres {x} que le français', () => {
    for (const key of MESSAGE_KEYS) expect(params(t(lang, key)), `${lang}:${key}`).toEqual(params(t('fr', key)));
  });

  it('paramètres remplacés', () => {
    expect(t(lang, 'mail.greeting', { name: 'Lea' })).toContain('Lea');
    expect(t(lang, 'meal.custom', { n: 5 })).toMatch(/5$/);
  });
});

describe('textes serveur : choix de langue', () => {
  it('italien : vouvoiement « Lei », anglais britannique', () => {
    expect(t('it-CH', 'push.meal.remaining', { energy: '500 kcal' })).toBe('Le restano 500 kcal oggi.');
    expect(t('en-GB', 'push.workout.next', { day: 'Day A', program: 'Full body' })).toBe('On the programme: Day A (Full body).');
    expect(t('en', 'mail.verify.subject')).toBe('Confirm your email address');
  });
});
