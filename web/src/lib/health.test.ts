import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n';
import {
  averageOf,
  formatBp,
  formatSleep,
  formatSteps,
  importErrorMessage,
  inBounds,
  localInputToIso,
  parseReportSearch,
  presetRange,
  reportSearch,
  scaleLabel,
  sleepFromInputs,
  wellbeingSeries,
} from './health';

const day = (date: string, p: Partial<Record<string, number | null>> = {}) => ({
  date,
  sleep_min: null,
  sleep_quality: null,
  steps: null,
  energy: null,
  mood: null,
  resting_hr: null,
  ...p,
});

afterEach(async () => {
  await i18n.changeLanguage('fr');
});

describe('affichage du bien-être', () => {
  it('durées de sommeil, pas, tension (formats de la langue)', async () => {
    expect(formatSleep(455)).toBe('7 h 35');
    expect(formatSleep(null)).toBe('—');
    expect(formatSteps(12500)).toMatch(/^12[\s'’]?500 pas$/);
    expect(formatBp(128, 82)).toBe('128/82 mmHg');
    expect(scaleLabel('mood', 3)).toBe('Neutre');
    await i18n.changeLanguage('de');
    expect(scaleLabel('mood', 1)).toBe('Sehr schlecht');
  });

  it('saisie du sommeil et bornes physiologiques', () => {
    expect(sleepFromInputs(7, 30)).toBe(450);
    expect(sleepFromInputs(null, null)).toBeNull();
    expect(sleepFromInputs(7, null)).toBe(420);
    expect(sleepFromInputs(25, 0)).toBeNaN();
    expect(inBounds('resting_hr', 24)).toBe(false);
    expect(inBounds('systolic', 120)).toBe(true);
    expect(inBounds('steps', null)).toBe(true);
  });

  it('séries et moyennes : jours renseignés seulement, ordre chronologique', () => {
    const days = [day('2026-12-03', { steps: 9000 }), day('2026-12-01', { steps: 3000 }), day('2026-12-02')];
    expect(wellbeingSeries(days, 'steps').map((p) => [p.date, p.value])).toEqual([
      ['2026-12-01', 3000],
      ['2026-12-03', 9000],
    ]);
    expect(averageOf(days, 'steps')).toBe(6000);
    expect(averageOf(days, 'mood')).toBeNull();
  });

  it('date et heure de l’appareil → instant ISO', () => {
    const iso = localInputToIso('2026-12-01', '07:30')!;
    expect(new Date(iso).getHours()).toBe(7);
    expect(localInputToIso('2026-12-01', '7h')).toBeNull();
  });
});

describe('paramètres du rapport', () => {
  it('aller-retour et valeurs inconnues ignorées', () => {
    const p = { from: '2026-09-01', to: '2026-12-01', sections: ['weight' as const, 'vitals' as const] };
    expect(parseReportSearch(reportSearch(p), '2026-12-09')).toEqual(p);
    expect(parseReportSearch('sections=weight,drop_table&from=x', '2026-12-09')).toEqual({
      from: '2026-09-11',
      to: '2026-12-09',
      sections: ['weight'],
    });
    expect(parseReportSearch('', '2026-12-09').sections).toEqual(['weight', 'nutrition']);
    expect(presetRange(30, '2026-12-09')).toEqual({ from: '2026-11-10', to: '2026-12-09' });
  });
});

describe('erreurs d’import traduites', () => {
  it('clé et colonne traduites, repli sur le message du serveur', async () => {
    const e = { key: 'range', message: 'steps : valeur hors limites (0 à 150000).', params: { field: 'steps', min: 0, max: 150000 } };
    expect(importErrorMessage(e)).toBe('pas : valeur hors limites (0 à 150000).');
    await i18n.changeLanguage('en');
    expect(importErrorMessage(e)).toBe('steps: value out of range (0 to 150000).');
    expect(importErrorMessage({ key: 'inconnue', message: 'Message serveur.' })).toBe('Message serveur.');
  });
});
