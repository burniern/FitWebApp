import { describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useTranslation } from 'react-i18next';
import i18n, { PSEUDO_LOCALE, setUiLanguage } from '.';
import { pseudoize, pseudoizeResources } from './pseudo';
import { setPreferences } from '../lib/preferences';
import { formatKcal, formatNumber, formatRelativeDay, getFormatLocale } from '../lib/format';

function Probe() {
  const { t } = useTranslation('today');
  return <h1>{t('title')}</h1>;
}

describe('i18n', () => {
  it('changements rapprochés : la dernière langue demandée l’emporte (chargement à la demande plus lent)', async () => {
    // Premier test du fichier : l'italien n'est pas encore chargé (chargement asynchrone, à la demande).
    expect(i18n.hasResourceBundle('it', 'today')).toBe(false);
    // Langue du navigateur (it, à charger) puis préférences du compte (fr, embarqué) aussitôt après.
    await act(async () => {
      const detected = setUiLanguage('it');
      const account = setUiLanguage('fr');
      await Promise.all([detected, account]);
    });
    expect(i18n.language).toBe('fr');
    expect(i18n.t('today:title')).toBe("Aujourd'hui");
  });

  it('français par défaut (tests), <html lang> suit la langue', async () => {
    expect(i18n.language).toBe('fr');
    render(<Probe />);
    expect(screen.getByRole('heading')).toHaveTextContent("Aujourd'hui");
    await act(() => setUiLanguage('de'));
    expect(document.documentElement.lang).toBe('de');
    await act(() => setUiLanguage('fr'));
    expect(document.documentElement.lang).toBe('fr');
  });

  it('change de langue à la volée (chargement à la demande) et re-rend les composants', async () => {
    render(<Probe />);
    await act(() => setUiLanguage('en'));
    expect(i18n.hasResourceBundle('en', 'common')).toBe(true);
    expect(i18n.t('common:meals.lunch')).toBe('Lunch');
    expect(screen.getByRole('heading')).toHaveTextContent('Today');
    await act(() => setUiLanguage('it'));
    expect(screen.getByRole('heading')).toHaveTextContent('Oggi');
    expect(i18n.t('today:workout.thisWeek', { count: 1 })).toBe('1 sessione questa settimana');
    expect(i18n.t('today:workout.thisWeek', { count: 4 })).toBe('4 sessioni questa settimana');
    await act(() => setUiLanguage('en'));
    expect(i18n.t('today:workout.thisWeek', { count: 1 })).toBe('1 workout this week');
    expect(i18n.t('today:workout.thisWeek', { count: 2 })).toBe('2 workouts this week');
    await act(() => setUiLanguage('fr'));
  });

  it('repli sur le français pour une clé absente de la langue', async () => {
    await i18n.changeLanguage('it');
    i18n.addResource('fr', 'common', 'testOnly', 'Seulement en français');
    expect(i18n.t('common:testOnly' as 'common:loading')).toBe('Seulement en français');
  });

  it('pluriels', () => {
    expect(i18n.t('today:workout.thisWeek', { count: 1 })).toBe('1 séance cette semaine');
    expect(i18n.t('today:workout.thisWeek', { count: 3 })).toBe('3 séances cette semaine');
    expect(i18n.t('today:workout.thisWeek', { count: 0 })).toBe('0 séance cette semaine');
  });

  it('les préférences pilotent la langue, la locale des formats et l’unité d’énergie', async () => {
    await act(async () => {
      setPreferences({ locale: 'en', region: 'GB' });
      await i18n.loadLanguages('en');
    });
    expect(getFormatLocale()).toBe('en-GB');
    expect(formatNumber(1234.5)).toBe('1,234.5');
    await act(async () => {
      setPreferences({ locale: 'de', region: 'CH', energy_unit: 'kj' });
    });
    expect(getFormatLocale()).toBe('de-CH');
    expect(formatKcal(1000)).toMatch(/^4.184 kJ$/);
    await act(async () => {
      setPreferences({ locale: 'fr', region: 'CH', energy_unit: 'kcal' });
    });
    expect(getFormatLocale()).toBe('fr-CH');
    expect(formatRelativeDay('2025-12-01', '2025-12-01')).toBe("Aujourd'hui");
  });

  it('pseudo-langue : accents, allongement ≥ 40 %, variables et balises conservées', () => {
    const p = pseudoize('Ajouter {{count}} <b>repas</b>');
    expect(p).toContain('{{count}}');
    expect(p).toContain('<b>');
    expect(p).toContain('</b>');
    expect(p).toMatch(/Áĵóúţéŕ/);
    expect(p.length).toBeGreaterThanOrEqual(Math.ceil('Ajouter {{count}} <b>repas</b>'.length * 1.4));
    expect(pseudoizeResources({ a: { b: 'Eau' } })).toEqual({ a: { b: expect.stringMatching(/^\[Éáú ·+\]$/) } });
  });

  it('pseudo-langue disponible en développement', async () => {
    await act(() => setUiLanguage(PSEUDO_LOCALE));
    expect(i18n.t('today:title')).toMatch(/^\[Áúĵóúŕď'ĥúí/);
    await act(() => setUiLanguage('fr'));
  });

  it('une langue demandée pendant le chargement d’une autre l’emporte (navigateur « de » puis préférence « fr »)', async () => {
    await act(() => setUiLanguage('fr'));
    // Oublie l'allemand (fichiers et état du chargeur) pour que son chargement soit réellement asynchrone.
    const connector = i18n.services.backendConnector as unknown as { state: Record<string, number> };
    for (const ns of Object.keys(i18n.store.data.de ?? {})) delete connector.state[`de|${ns}`];
    delete i18n.store.data.de;
    await act(async () => {
      const loadingDe = setUiLanguage('de'); // fichiers allemands en cours de chargement
      await setUiLanguage('fr');
      await loadingDe;
    });
    expect(i18n.language).toBe('fr');
    expect(document.documentElement.lang).toBe('fr');
  });
});
