import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  HealthReport,
  ImportPreview,
  ImportRequest,
  ShortcutToken,
  WellbeingDayInput,
  WellbeingSettings,
} from '@shared/types';
import { App, createQueryClient } from '../../App';
import { bodyOf, mockApi, type Handler } from '../../test/mockApi';

vi.mock('../../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

const ME: Handler = () => ({ status: 200, body: { authenticated: true, onboarded: true } });

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const settingsRoute = (s: WellbeingSettings): Handler => () => ({ status: 200, body: s });

afterEach(() => vi.unstubAllGlobals());

describe('Progrès › Bien-être', () => {
  it('onglet masqué quand le suivi est désactivé', async () => {
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/wellbeing/settings': settingsRoute({ enabled: false, vitals_enabled: false, today_card: false }),
      'GET /api/weights': () => ({ status: 200, body: [] }),
    });
    renderAt('/progres');
    expect(await screen.findByTestId('progress-tab-cardio')).toBeInTheDocument();
    expect(screen.queryByTestId('progress-tab-bien-etre')).not.toBeInTheDocument();
  });

  it('saisie rapide en gros boutons, sans tension par défaut', async () => {
    const puts: WellbeingDayInput[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/wellbeing/settings': settingsRoute({ enabled: true, vitals_enabled: false, today_card: false }),
      'GET /api/wellbeing': () => ({ status: 200, body: [] }),
      'PUT /api/wellbeing/day': (init) => {
        const b = bodyOf<WellbeingDayInput>(init);
        puts.push(b);
        return { status: 200, body: { ...b } };
      },
    });
    renderAt('/progres?onglet=bien-etre');
    const form = await screen.findByTestId('wellbeing-form');
    expect(screen.queryByTestId('bp-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('wellbeing-hr')).not.toBeInTheDocument();
    await userEvent.type(within(form).getByTestId('wellbeing-sleep-h'), '7');
    await userEvent.type(within(form).getByTestId('wellbeing-sleep-m'), '30');
    await userEvent.click(screen.getByTestId('scale-energy-4'));
    expect(screen.getByTestId('scale-energy-4')).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(screen.getByTestId('scale-mood-5'));
    await userEvent.type(screen.getByTestId('wellbeing-steps'), '8500');
    await userEvent.click(screen.getByTestId('wellbeing-save'));
    await waitFor(() => expect(puts).toHaveLength(1));
    expect(puts[0]).toMatchObject({ sleep_min: 450, energy: 4, mood: 5, steps: 8500, sleep_quality: null });
    expect(puts[0]).not.toHaveProperty('resting_hr');
    // Repères publics neutres + renvoi au médecin, jamais d'interprétation.
    expect(screen.getByTestId('health-reference')).toHaveTextContent(/parlez-en à votre médecin/);
  });

  it('tension activée : mesure ajoutée, diastolique < systolique vérifiée', async () => {
    const posts: unknown[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/wellbeing/settings': settingsRoute({ enabled: true, vitals_enabled: true, today_card: false }),
      'GET /api/wellbeing': () => ({ status: 200, body: [] }),
      'GET /api/blood-pressure': () => ({ status: 200, body: [] }),
      'POST /api/blood-pressure': (init) => {
        posts.push(bodyOf(init));
        return { status: 201, body: { id: 1, ...bodyOf<object>(init), date: '2026-12-09', pulse: null, note: null } };
      },
    });
    renderAt('/progres?onglet=bien-etre');
    await screen.findByTestId('bp-card');
    expect(screen.getByTestId('health-reference')).toHaveTextContent(/140\/90 mmHg/);
    await userEvent.type(screen.getByTestId('bp-sys'), '80');
    await userEvent.type(screen.getByTestId('bp-dia'), '90');
    await userEvent.click(screen.getByTestId('bp-save'));
    expect(await screen.findByText('La diastolique doit être inférieure à la systolique.')).toBeInTheDocument();
    await userEvent.clear(screen.getByTestId('bp-sys'));
    await userEvent.type(screen.getByTestId('bp-sys'), '128');
    await userEvent.clear(screen.getByTestId('bp-dia'));
    await userEvent.type(screen.getByTestId('bp-dia'), '82');
    await userEvent.click(screen.getByTestId('bp-save'));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toMatchObject({ systolic: 128, diastolic: 82, pulse: null });
  });
});

describe('Préférences › Bien-être', () => {
  it('valeurs par défaut documentées et enregistrement immédiat', async () => {
    const saved: WellbeingSettings[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/wellbeing/settings': settingsRoute({ enabled: true, vitals_enabled: false, today_card: false }),
      'PUT /api/wellbeing/settings': (init) => {
        saved.push(bodyOf(init));
        return { status: 200, body: bodyOf(init) };
      },
    });
    renderAt('/profil/preferences');
    const vitals = await screen.findByTestId('pref-wellbeing-vitals_enabled');
    await waitFor(() => expect(vitals).not.toBeDisabled());
    expect(vitals).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('pref-wellbeing-today_card')).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(screen.getByTestId('pref-wellbeing-today_card'));
    await waitFor(() => expect(saved).toEqual([{ enabled: true, vitals_enabled: false, today_card: true }]));
  });
});

const REPORT: HealthReport = {
  from: '2026-09-11',
  to: '2026-12-09',
  generated_at: '2026-12-09T10:00:00.000Z',
  sections: ['weight', 'vitals'],
  user: { display_name: 'Léa Muster', birth_year: 1980, sex: 'female', height_cm: 168 },
  weight: {
    entries: [],
    first: 72,
    last: 70.5,
    change_kg: -1.5,
    stat: { avg: 71.2, min: 70.5, max: 72, count: 12 },
  },
  vitals: {
    systolic: { avg: 126, min: 118, max: 135, count: 8 },
    diastolic: { avg: 81, min: 76, max: 88, count: 8 },
    pulse: { avg: null, min: null, max: null, count: 0 },
    resting_hr: { avg: 61, min: 58, max: 64, count: 20 },
    readings: [{ id: 3, measured_at: '2026-12-08T06:10:00.000Z', date: '2026-12-08', systolic: 128, diastolic: 82, pulse: 64, note: null }],
  },
};

describe('Rapport imprimable', () => {
  it('réglages → page imprimable, impression par le navigateur', async () => {
    const urls: string[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/wellbeing/settings': settingsRoute({ enabled: true, vitals_enabled: true, today_card: false }),
      'GET /api/report': (_i, url) => {
        urls.push(url);
        return { status: 200, body: REPORT };
      },
    });
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderAt('/profil/rapport');
    await userEvent.click(await screen.findByTestId('report-section-vitals'));
    await userEvent.click(screen.getByTestId('report-open'));
    const sheet = await screen.findByTestId('report-sheet');
    expect(urls[0]).toMatch(/sections=weight,nutrition,training,vitals$/);
    expect(sheet).toHaveTextContent('Léa Muster');
    expect(sheet).toHaveTextContent('Tension et fréquence cardiaque');
    expect(sheet).toHaveTextContent(/−1,5 kg/);
    expect(sheet).toHaveTextContent('128/82');
    expect(sheet).toHaveTextContent(/sans vérification ni interprétation médicale/);
    await userEvent.click(screen.getByTestId('report-print'));
    expect(print).toHaveBeenCalledTimes(1);
  });
});

describe('Import CSV avec aperçu', () => {
  it('aperçu (lignes, doublons, erreurs) puis import', async () => {
    const requests: ImportRequest[] = [];
    const preview: ImportPreview = {
      counts: [{ kind: 'weights', rows: 2, new: 1, duplicates: 1 }],
      errors: [{ line: 4, kind: 'weights', key: 'range', message: 'weight_kg : valeur hors limites (20 à 400).', params: { field: 'weight_kg', min: 20, max: 400 } }],
      error_count: 1,
      sample: [{ kind: 'weights', line: 2, values: { date: '2026-12-01', weight_kg: 72.5 }, duplicate: false }],
      separator: ';',
    };
    mockApi({
      'GET /api/auth/me': ME,
      'POST /api/data/import/preview': (init) => {
        requests.push(bodyOf(init));
        return { status: 200, body: preview };
      },
      'POST /api/data/import': (init) => {
        requests.push(bodyOf(init));
        return { status: 200, body: { imported: 1, replaced: 0, skipped: 1, errors: 1, counts: preview.counts } };
      },
    });
    renderAt('/profil/donnees');
    const card = await screen.findByTestId('import-card');
    const csv = 'date;weight_kg\n2026-12-01;72,5\n2026-11-30;73\n2026-11-29;999\n';
    await userEvent.upload(within(card).getByTestId('import-file'), new File([csv], 'poids.csv', { type: 'text/csv' }));
    const p = await screen.findByTestId('import-preview');
    expect(requests[0]).toEqual({ source: 'csv', kind: 'weights', content: csv });
    expect(within(p).getByTestId('import-count-weights')).toHaveTextContent(/Poids\s*2\s*1\s*1/);
    expect(within(p).getByTestId('import-line-errors')).toHaveTextContent('Ligne 4 : poids : valeur hors limites (20 à 400).');
    await userEvent.click(screen.getByTestId('import-commit'));
    expect(await screen.findByTestId('import-result')).toHaveTextContent('Ajoutées : 1');
    expect(requests[1]).toMatchObject({ source: 'csv', kind: 'weights', mode: 'skip' });
  });

  it('fichier trop gros refusé avant tout envoi', async () => {
    const fetchMock = mockApi({ 'GET /api/auth/me': ME });
    renderAt('/profil/donnees');
    const card = await screen.findByTestId('import-card');
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'gros.csv', { type: 'text/csv' });
    await userEvent.upload(within(card).getByTestId('import-file'), big);
    expect(await screen.findByTestId('import-error')).toHaveTextContent('Fichier trop volumineux');
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/api/data/import'))).toBe(false);
  });
});

describe('Raccourcis iPhone', () => {
  it('jeton affiché une seule fois, guide, révocation', async () => {
    let tokens: ShortcutToken[] = [];
    const item: ShortcutToken = {
      id: 7,
      name: 'iPhone eau',
      prefix: 'fwa_AbCd',
      scopes: ['water:write'],
      created_at: '2026-12-09T10:00:00.000Z',
      expires_at: '2027-03-09T10:00:00.000Z',
      last_used_at: null,
      use_count: 0,
      revoked_at: null,
      status: 'active',
    };
    const created: unknown[] = [];
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/shortcut-tokens': () => ({ status: 200, body: tokens }),
      'POST /api/shortcut-tokens': (init) => {
        created.push(bodyOf(init));
        tokens = [item];
        return { status: 201, body: { token: `fwa_${'x'.repeat(43)}`, item } };
      },
      'DELETE /api/shortcut-tokens/7': () => {
        tokens = [{ ...item, status: 'revoked', revoked_at: '2026-12-09T11:00:00.000Z' }];
        return { status: 204 };
      },
    });
    renderAt('/profil/raccourcis');
    expect(await screen.findByText('Aucun jeton')).toBeInTheDocument();
    expect(screen.getByTestId('guide-url')).toHaveTextContent(/\/api\/shortcuts\/water$/);
    expect(screen.getByTestId('guide-body')).toHaveTextContent('{ "ml": 250 }');
    await userEvent.click(screen.getByTestId('guide-action-steps'));
    expect(screen.getByTestId('guide-url')).toHaveTextContent(/\/api\/shortcuts\/steps$/);

    await userEvent.type(screen.getByTestId('token-name'), 'iPhone eau');
    await userEvent.click(screen.getByTestId('token-create-submit'));
    expect(await screen.findByTestId('token-value')).toHaveTextContent(`fwa_${'x'.repeat(43)}`);
    expect(created).toEqual([{ name: 'iPhone eau', scopes: ['water:write'], expires_days: 90 }]);
    await userEvent.click(screen.getByTestId('token-done'));
    expect(screen.queryByTestId('token-value')).not.toBeInTheDocument();
    expect(await screen.findByTestId('token-7')).toHaveTextContent('fwa_AbCd…');

    await userEvent.click(screen.getByTestId('token-revoke-7'));
    await userEvent.click(await screen.findByTestId('confirm-delete'));
    await waitFor(() => expect(screen.getByTestId('token-7')).toHaveTextContent('Révoqué'));
  });
});
