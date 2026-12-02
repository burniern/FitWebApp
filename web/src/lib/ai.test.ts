import { describe, expect, it } from 'vitest';
import { aiRemainingText, aiStatusOf, aiUnavailableMessage, aiVisibility, formatResetDate } from './ai';
import { aiStatusFixture, meFixture } from '../test/accountFixtures';

describe('capacité IA par utilisateur', () => {
  it('visibilité : chargement, disponible, indisponible (visible) ou masquée', () => {
    expect(aiVisibility(null)).toBe('loading');
    expect(aiVisibility(undefined)).toBe('loading');
    expect(aiVisibility(aiStatusFixture())).toBe('available');
    for (const reason of ['quota', 'budget', 'email_unverified'] as const) {
      expect(aiVisibility(aiStatusFixture({ available: false, reason }))).toBe('unavailable');
    }
    for (const reason of ['disabled', 'not_configured', null] as const) {
      expect(aiVisibility(aiStatusFixture({ available: false, reason }))).toBe('hidden');
    }
  });

  it('lit me.ai_features (null si absent)', () => {
    expect(aiStatusOf(meFixture(), 'photo')?.available).toBe(true);
    expect(aiStatusOf(null, 'photo')).toBeNull();
    const legacy = { ...meFixture(), ai_features: undefined } as unknown as Parameters<typeof aiStatusOf>[0];
    expect(aiStatusOf(legacy, 'program')).toBeNull();
  });

  it('quota restant formulé simplement, au singulier ou au pluriel', () => {
    expect(aiRemainingText('photo', aiStatusFixture({ used: 1, limit: 3, period: 'week' }))).toBe('2 analyses restantes cette semaine');
    expect(aiRemainingText('photo', aiStatusFixture({ used: 4, limit: 5, period: 'day' }))).toBe('1 analyse restante aujourd’hui');
    expect(aiRemainingText('program', aiStatusFixture({ used: 0, limit: 1, period: 'month' }))).toBe('1 programme restant ce mois-ci');
    expect(aiRemainingText('photo', aiStatusFixture({ available: false, reason: 'quota' }))).toBeNull();
  });

  it('messages positifs selon la raison', () => {
    const quota = aiUnavailableMessage('photo', aiStatusFixture({ available: false, reason: 'quota', period: 'day', used: 3, limit: 3, resets_at: '2026-12-03T00:00:00' }));
    expect(quota).toBe(`Plus d’analyses aujourd’hui, renouvelées le ${formatResetDate('2026-12-03T00:00:00')}.`);
    expect(formatResetDate('2026-12-03T00:00:00')).toBe('jeudi 3 décembre');
    expect(aiUnavailableMessage('photo', aiStatusFixture({ available: false, reason: 'budget' }))).toBe(
      'L’assistant photo fait une pause ce mois-ci.',
    );
    expect(aiUnavailableMessage('program', aiStatusFixture({ available: false, reason: 'email_unverified' }))).toBe(
      'Vérifiez votre e-mail pour utiliser l’assistant.',
    );
    expect(aiUnavailableMessage('photo', aiStatusFixture({ available: false, reason: 'disabled' }))).toBeNull();
    expect(aiUnavailableMessage('photo', aiStatusFixture())).toBeNull();
  });
});
