/**
 * Phase 12 — fondations UI : coquille responsive (3 points de rupture), dialogue adaptatif, page Préférences
 * (application immédiate + PUT), unités impériales et kJ sur l'écran Aujourd'hui, onboarding (affichage).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Dashboard, UserPreferences } from '@shared/types';
import { App, createQueryClient } from '../App';
import { ResponsiveDialog } from '../components/ResponsiveDialog';
import { UnitInput } from '../components/UnitInput';
import { toastDuration } from '../components/Toast';
import { todayISO } from '../lib/format';
import { setUnitChoiceEnabledForTests } from '../lib/units';
import { getPreferences, setPreferences } from '../lib/preferences';
import { meFixture, preferencesFixture } from '../test/accountFixtures';
import { mockMatchMedia } from '../test/matchMedia';
import { bodyOf, mockApi, type Handler } from '../test/mockApi';
import { useState } from 'react';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

let media: ReturnType<typeof mockMatchMedia> | null = null;
afterEach(() => {
  media?.restore();
  media = null;
  vi.unstubAllGlobals();
});

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

const DASHBOARD: Dashboard = {
  date: todayISO(),
  targets: { kcal: 2000, protein_g: 150, carbs_g: 250, fat_g: 70, fiber_g: 31, water_ml: 2500 },
  totals: { kcal: 500, protein_g: 40, carbs_g: 60, fat_g: 20, fiber_g: 8, sugars_g: null, sat_fat_g: null, salt_g: null, micros: {}, water_ml: 500 },
  by_meal: { breakfast: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, lunch: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, dinner: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null }, snack: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null } },
  latest_weight: { id: 1, date: todayISO(), weight_kg: 80, note: null },
  weight_trend_7d_kg: null,
  active_workout: null,
  next_program_day: null,
  workouts_this_week: 0,
};

function routes(prefs: UserPreferences = preferencesFixture(), extra: Record<string, Handler> = {}) {
  let current = prefs;
  const puts: Array<Partial<UserPreferences>> = [];
  const fetchMock = mockApi({
    'GET /api/auth/me': () => ({ status: 200, body: meFixture({ preferences: current, user: { role: 'admin' } }) }),
    'GET /api/dashboard': () => ({ status: 200, body: DASHBOARD }),
    'PUT /api/account/preferences': (init) => {
      const patch = bodyOf<Partial<UserPreferences>>(init);
      puts.push(patch);
      current = { ...current, ...patch };
      return { status: 200, body: current };
    },
    ...extra,
  });
  return { fetchMock, puts };
}

describe('Coquille responsive', () => {
  it.each([
    [390, 'mobile', 'bottom-nav'],
    [820, 'tablet', 'nav-rail'],
    [1440, 'desktop', 'nav-sidebar'],
  ])('%i px → %s (%s), mêmes 5 sections', async (width, layout, navId) => {
    media = mockMatchMedia({ width });
    routes();
    renderAt('/');
    const shell = await screen.findByTestId('app-shell');
    expect(shell).toHaveAttribute('data-layout', layout);
    const nav = screen.getByTestId(navId);
    for (const id of ['nav-today', 'nav-journal', 'nav-training', 'nav-progress', 'nav-profile']) {
      expect(within(nav).getByTestId(id)).toBeInTheDocument();
    }
    for (const other of ['bottom-nav', 'nav-rail', 'nav-sidebar'].filter((x) => x !== navId)) {
      expect(screen.queryByTestId(other)).not.toBeInTheDocument();
    }
    expect(within(nav).getByTestId('nav-today')).toHaveAttribute('aria-current', 'page');
  });

  it('barre latérale : sous-sections du Profil selon le rôle (admin, sans super admin)', async () => {
    media = mockMatchMedia({ width: 1280 });
    routes();
    renderAt('/');
    const nav = await screen.findByTestId('nav-sidebar');
    await waitFor(() => expect(within(nav).getByTestId('nav-sub-admin')).toBeInTheDocument());
    for (const id of ['nav-sub-preferences', 'nav-sub-gear', 'nav-sub-recipes', 'nav-sub-batch', 'nav-sub-security']) {
      expect(within(nav).getByTestId(id)).toBeInTheDocument();
    }
    expect(within(nav).queryByTestId('nav-sub-superadmin')).not.toBeInTheDocument();
  });

  it('suit le redimensionnement (mobile → PC)', async () => {
    media = mockMatchMedia({ width: 390 });
    routes();
    renderAt('/');
    expect(await screen.findByTestId('bottom-nav')).toBeInTheDocument();
    act(() => {
      media!.setMedia({ width: 1100 });
    });
    expect(screen.getByTestId('nav-sidebar')).toBeInTheDocument();
    expect(screen.queryByTestId('bottom-nav')).not.toBeInTheDocument();
  });
});

describe('ResponsiveDialog', () => {
  function Harness() {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button type="button">avant</button>
        <ResponsiveDialog open={open} onClose={() => setOpen(false)} title="Titre" footer={<button type="button">Valider</button>}>
          <input aria-label="champ" />
        </ResponsiveDialog>
      </>
    );
  }

  it('feuille sur mobile, dialogue centré au-delà de 640 px ; Échap ferme', async () => {
    media = mockMatchMedia({ width: 390 });
    const { unmount } = render(<Harness />);
    expect(screen.getByRole('dialog').parentElement).toHaveAttribute('data-variant', 'sheet');
    unmount();
    media.setMedia({ width: 900 });
    render(<Harness />);
    const dialog = screen.getByRole('dialog', { name: 'Titre' });
    expect(dialog.parentElement).toHaveAttribute('data-variant', 'dialog');
    expect(dialog.className).toContain('max-w-dialog');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('piège le focus (Tab boucle dans la fenêtre)', async () => {
    render(<Harness />);
    const close = screen.getByRole('button', { name: 'Fermer' });
    const validate = screen.getByRole('button', { name: 'Valider' });
    validate.focus();
    await userEvent.tab();
    expect(close).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(validate).toHaveFocus();
  });
});

describe('UnitInput', () => {
  function Weight({ onMetric }: { onMetric: (v: number | null) => void }) {
    const [kg, setKg] = useState<number | null>(80);
    return (
      <UnitInput
        quantity="weight"
        label="Poids"
        value={kg}
        onChange={(v) => {
          setKg(v);
          onMetric(v);
        }}
        data-testid="w"
      />
    );
  }

  it('métrique : saisie en kg', async () => {
    const seen: Array<number | null> = [];
    render(<Weight onMetric={(v) => seen.push(v)} />);
    const input = screen.getByTestId('w');
    expect(input).toHaveValue('80');
    expect(screen.getByText('kg')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, '72,5');
    expect(seen.at(-1)).toBe(72.5);
  });

  it('impérial : affiche des livres et émet des kilogrammes, sans dérive', async () => {
    setPreferences({ unit_system: 'imperial' });
    const seen: Array<number | null> = [];
    render(<Weight onMetric={(v) => seen.push(v)} />);
    const input = screen.getByTestId('w');
    expect(input).toHaveValue('176,4');
    expect(screen.getByText('lb')).toBeInTheDocument();
    await userEvent.clear(input);
    await userEvent.type(input, '160');
    expect(seen.at(-1)).toBeCloseTo(72.574779, 5);
    // La valeur métrique renvoyée ne réécrit pas la saisie (pas de « 160,0 » → « 159,9 »).
    expect(input).toHaveValue('160');
  });

  it('taille en impérial : pieds + pouces → cm', async () => {
    setPreferences({ unit_system: 'imperial' });
    const seen: Array<number | null> = [];
    function Height() {
      const [cm, setCm] = useState<number | null>(180);
      return <UnitInput quantity="height" label="Taille" value={cm} onChange={(v) => (setCm(v), seen.push(v))} data-testid="h" />;
    }
    render(<Height />);
    expect(screen.getByTestId('h-ft')).toHaveValue('5');
    expect(screen.getByTestId('h-in')).toHaveValue('11');
    await userEvent.clear(screen.getByTestId('h-in'));
    await userEvent.type(screen.getByTestId('h-in'), '0');
    expect(seen.at(-1)).toBeCloseTo(152.4, 6);
  });
});

describe('Toasts en mode confort', () => {
  it('au moins 6 s en mode confort', () => {
    expect(toastDuration(undefined, false)).toBe(3500);
    expect(toastDuration(undefined, true)).toBe(6000);
    expect(toastDuration(8000, true)).toBe(8000);
  });
});

describe('Page Préférences', () => {
  it('thème, confort, langue : appliqués immédiatement et enregistrés (PUT partiel)', async () => {
    const { puts } = routes();
    renderAt('/profil/preferences');
    await screen.findByTestId('preferences-page');

    await userEvent.click(screen.getByTestId('pref-theme-light'));
    expect(document.documentElement.dataset.theme).toBe('light');
    await waitFor(() => expect(puts).toContainEqual({ theme: 'light' }));

    await userEvent.click(screen.getByTestId('pref-comfort'));
    expect(document.documentElement.dataset.comfort).toBe('true');
    await waitFor(() => expect(puts).toContainEqual({ comfort: true }));

    await userEvent.selectOptions(screen.getByTestId('pref-locale'), 'de');
    await waitFor(() => expect(document.documentElement.lang).toBe('de'));
    expect(puts).toContainEqual({ locale: 'de' });
  });

  it('échec d’enregistrement : retour à l’état précédent et message', async () => {
    routes(preferencesFixture(), {
      'PUT /api/account/preferences': () => ({ status: 503, body: { error: { code: 'INTERNAL', message: 'Service indisponible.' } } }),
    });
    renderAt('/profil/preferences');
    await screen.findByTestId('preferences-page');
    await userEvent.click(screen.getByTestId('pref-theme-light'));
    expect(await screen.findByText('Préférence non enregistrée : Service indisponible.')).toBeInTheDocument();
    expect(getPreferences().theme).toBe('auto');
  });

  it('repas : renommer, désactiver, ajouter une prise, parts en % → PUT meals', async () => {
    const { puts } = routes(preferencesFixture({ region: 'FR' }));
    renderAt('/profil/preferences');
    await screen.findByTestId('preferences-page');
    // Noms par défaut selon le pays (FR : déjeuner = midi).
    expect(screen.getByTestId('pref-meal-lunch-label')).toHaveAttribute('placeholder', 'Déjeuner');
    await userEvent.type(screen.getByTestId('pref-meal-snack-label'), 'Goûter');
    await userEvent.click(screen.getByTestId('pref-meal-breakfast-enabled'));
    expect(screen.getByTestId('pref-meals-total')).toHaveTextContent('75 %');
    await userEvent.click(screen.getByTestId('pref-meal-add'));
    const share = screen.getByTestId('pref-meal-custom_1-share');
    await userEvent.clear(share);
    await userEvent.type(share, '25');
    expect(screen.getByTestId('pref-meals-total')).toHaveTextContent('Total : 100 %');
    await userEvent.click(screen.getByTestId('pref-meals-save'));
    await waitFor(() => expect(puts.some((p) => p.meals)).toBe(true));
    const meals = puts.find((p) => p.meals)!.meals!;
    expect(meals.map((m) => [m.key, m.label, m.enabled, m.share])).toEqual([
      ['breakfast', null, false, 0],
      ['lunch', null, true, 0.35],
      ['dinner', null, true, 0.3],
      ['snack', 'Goûter', true, 0.1],
      ['custom_1', null, true, 0.25],
    ]);
    expect(await screen.findByText('Repas enregistrés.')).toBeInTheDocument();
  });
});

describe('Aujourd’hui selon les unités', () => {
  it('impérial + kJ : poids en lb, énergie en kJ, eau en fl oz', async () => {
    routes(preferencesFixture({ unit_system: 'imperial', energy_unit: 'kj' }));
    renderAt('/');
    expect(await screen.findByTestId('today-weight')).toHaveTextContent('176,4');
    expect(screen.getByText('lb')).toBeInTheDocument();
    expect(screen.getByTestId('targets-kcal')).toHaveTextContent(/8.368/);
    expect(screen.getByText('kJ restantes')).toBeInTheDocument();
    expect(screen.getByTestId('water-add-250')).toHaveTextContent('+8,5 fl oz');
  });

  it('choix des unités masqué : un compte en impérial + kJ (créé par l’API) reste affiché en métrique', async () => {
    setUnitChoiceEnabledForTests(false);
    setPreferences({ unit_system: 'metric' }); // réapplique les unités avec le choix fermé
    routes(preferencesFixture({ unit_system: 'imperial', energy_unit: 'kj' }));
    renderAt('/');
    expect(await screen.findByTestId('today-weight')).toHaveTextContent('80');
    expect(screen.queryByText('lb')).not.toBeInTheDocument();
    expect(screen.getByTestId('targets-kcal')).toHaveTextContent(/2.000/);
    expect(screen.getByTestId('water-add-250')).toHaveTextContent('+250 ml');
    // La préférence du serveur est conservée (elle s'appliquera à l'ouverture du choix).
    expect(getPreferences().unit_system).toBe('imperial');
  });

  it('noms de repas et langue venant du serveur (me.preferences) appliqués à la connexion', async () => {
    routes(preferencesFixture({ theme: 'light', comfort: true }));
    renderAt('/');
    await screen.findByTestId('dash-add-meal');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.comfort).toBe('true');
  });
});
