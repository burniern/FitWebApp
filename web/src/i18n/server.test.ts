/**
 * Phase 14 : messages rédigés par le serveur traduits par le client (espace `server`).
 * - erreurs : clé stable (`errors.<key>` + paramètres), repli sur le code hors français, puis sur le message ;
 * - avertissements du plan de batch : codes avec paramètres, unités de l'utilisateur.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BatchWarning } from '@shared/types';
import { api, serverErrorMessage } from '../api/client';
import { batchWarningText } from '../lib/batch';
import { setFormatLocale } from '../lib/format';
import { setUnitPreferences } from '../lib/units';
import i18n from '.';

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const load = (lang: string) =>
  JSON.parse(readFileSync(join(__dirname, '..', 'locales', lang, 'server.json'), 'utf8')) as {
    errors: Record<string, string>;
    codes: Record<string, string>;
  };

beforeEach(async () => {
  await i18n.loadLanguages(['de', 'it', 'en']);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await i18n.changeLanguage('fr');
  setFormatLocale('fr-CH');
  setUnitPreferences({ system: 'metric', energy: 'kcal' });
});

describe('erreurs du serveur traduites', () => {
  it('clé connue + paramètres → message dans la langue de l’interface', async () => {
    await i18n.changeLanguage('de');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(429, {
          error: {
            code: 'RATE_LIMITED',
            message: 'Limite quotidienne de générations de batch cooking atteinte (2 par jour). Réessayez demain.',
            key: 'batch_daily_limit',
            params: { limit: 2 },
          },
        }),
      ),
    );
    await expect(api('POST', '/api/batch/plans', {})).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      message: 'Tageslimit für Batch-Cooking-Pläne erreicht (2 pro Tag). Versuchen Sie es morgen erneut.',
    });
  });

  it('français : texte identique au message du serveur', () => {
    expect(serverErrorMessage({ code: 'NOT_FOUND', message: 'Aliment introuvable.', key: 'food_not_found' })).toBe(
      'Aliment introuvable.',
    );
  });

  it('clé inconnue : libellé du code hors français, message du serveur en français', async () => {
    const err = { code: 'VALIDATION' as const, message: 'Données invalides (kcal) : trop grand' };
    expect(serverErrorMessage(err)).toBe('Données invalides (kcal) : trop grand');
    await i18n.changeLanguage('it');
    expect(serverErrorMessage(err)).toBe('Dati non validi: controlli quanto ha inserito.');
    expect(serverErrorMessage({ ...err, key: 'pas_une_cle' })).toBe('Dati non validi: controlli quanto ha inserito.');
    await i18n.changeLanguage('en');
    expect(serverErrorMessage({ code: 'NOT_FOUND', message: 'Pesée introuvable.', key: 'weight_not_found' })).toBe(
      'Weigh-in not found.',
    );
  });

  it('chaque code du contrat a un libellé, dans les 4 langues', () => {
    const codes = Object.keys(load('fr').codes).sort();
    expect(codes).toContain('INTERNAL');
    for (const lang of ['de', 'it', 'en']) expect(Object.keys(load(lang).codes).sort()).toEqual(codes);
  });

  it('aucun ß dans les textes allemands (orthographe suisse)', () => {
    expect(JSON.stringify(load('de'))).not.toContain('ß');
  });
});

describe('avertissements du plan de batch traduits', () => {
  const clamped: BatchWarning = {
    key: 'portion_clamped',
    params: { grams: 350, title: 'Gratin', meal: 'lunch', kcal: 610, target: 774 },
    text: 'Portion bornée à 350 g pour « Gratin » (Dîner) : 610 kcal au lieu de 774 kcal.',
  };

  it('français métrique : identique au texte du serveur', () => {
    expect(batchWarningText(clamped).replace(/[\u00a0\u202f]/g, ' ')).toBe(clamped.text);
  });

  it('allemand : groupe, repas et motifs de rejet traduits', async () => {
    await i18n.changeLanguage('de');
    setFormatLocale('de-CH');
    expect(batchWarningText({ key: 'no_recipe_for_group', params: { group: 'breakfast' }, text: '' })).toBe(
      'Kein passendes Rezept gefunden für das Frühstück.',
    );
    expect(
      batchWarningText({
        key: 'rejected',
        params: { count: 3 },
        reasons: [
          { key: 'too_long', count: 2, params: {} },
          { key: 'contains', count: 1, params: { term: 'porc' } },
        ],
        text: '',
      }),
    ).toBe('3 Rezept(e) aussortiert: zu lange (2) und enthält «porc» (1).');
    expect(batchWarningText({ key: 'estimated_weights', params: {}, titles: ['A', 'B'], text: '' })).toBe(
      'Geschätzte Gewichte (Stück, Löffel) für «A» und «B».',
    );
  });

  it('impérial : masses et énergie converties', async () => {
    await i18n.changeLanguage('en');
    setFormatLocale('en-GB');
    setUnitPreferences({ system: 'imperial', energy: 'kj' });
    const text = batchWarningText(clamped).replace(/[\u00a0\u202f]/g, ' ');
    expect(text).toMatch(/^Portion capped at 12 oz for “Gratin” \(.+\): 2[\s,.]?552 kJ instead of 3[\s,.]?238 kJ\.$/);
    expect(text).not.toMatch(/\b(g|kcal)\b/);
  });

  it('texte inconnu (ancien plan) : affiché tel quel', () => {
    expect(batchWarningText({ key: 'text', params: {}, text: 'Ancien avertissement.' })).toBe('Ancien avertissement.');
  });
});
