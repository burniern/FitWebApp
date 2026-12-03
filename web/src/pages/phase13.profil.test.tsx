/**
 * Phase 13 (profil, compte, administration, batch) : unités impériales, mise en page PC, langue, clavier.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { AdminUser, Profile } from '@shared/types';
import { App, createQueryClient } from '../App';
import i18n from '../i18n';
import { setBatchPollInterval } from '../api/batch';
import { resetBatchStore } from '../lib/batchStore';
import { formatFoodMass, formatQuantity as formatBatchQuantity, formatPeriod } from '../lib/batch';
import { formatNumber, formatQuantity } from '../lib/format';
import { setPreferences } from '../lib/preferences';
import { formatDays, formatTime } from '../lib/reminders';
import { memoryKV } from '../lib/workoutStore';
import { meFixture, preferencesFixture, userFixture } from '../test/accountFixtures';
import { KITCHEN, plan } from '../test/batchFixtures';
import { mockMatchMedia } from '../test/matchMedia';
import { mockApi, type Handler } from '../test/mockApi';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

let media: ReturnType<typeof mockMatchMedia> | null = null;

function renderAt(path: string) {
  window.history.pushState({}, '', path);
  return render(<App queryClient={createQueryClient()} />);
}

beforeEach(() => {
  localStorage.clear();
  resetBatchStore(memoryKV());
  setBatchPollInterval(30);
});

afterEach(() => {
  media?.restore();
  media = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const ME: Handler = () => ({ status: 200, body: { authenticated: true, onboarded: true } });

describe('Unités impériales (choix ouvert en test)', () => {
  it('batch : quantités d’ingrédients et portions en oz / lb / fl oz, stockage inchangé', () => {
    setPreferences({ unit_system: 'imperial' });
    expect(formatBatchQuantity(250, 'g')).toBe(`${formatNumber(8.8, 1)} oz`);
    expect(formatBatchQuantity(1250, 'g')).toBe(`${formatNumber(2.76, 2)} lb`);
    expect(formatBatchQuantity(1.2, 'kg')).toBe(`${formatNumber(2.65, 2)} lb`);
    expect(formatBatchQuantity(500, 'ml')).toMatch(/16,9\sfl oz/);
    expect(formatBatchQuantity(2, 'pièce')).toBe('2 pièces');
    expect(formatFoodMass(420)).toBe('15 oz');
    setPreferences({ unit_system: 'metric' });
    expect(formatBatchQuantity(1250, 'g')).toBe(`${formatNumber(1.25, 2)} kg`);
    expect(formatFoodMass(420)).toMatch(/^420\sg$/);
  });

  it('profil : taille en pieds et pouces, poids en livres', async () => {
    setPreferences({ unit_system: 'imperial' });
    const profile = {
      sex: 'male',
      birth_date: '1990-01-01',
      height_cm: 180,
      weight_kg: 80,
      activity_level: 'light',
      goal: 'maintain',
      weekly_rate_kg: 0,
      targets_mode: 'auto',
      targets: { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60, fiber_g: 30, water_ml: 2500 },
      computed_targets: { kcal: 2000, protein_g: 150, carbs_g: 200, fat_g: 60, fiber_g: 30, water_ml: 2500 },
      age: 36,
      bmr: 1700,
      tdee: 2000,
      onboarded: true,
      updated_at: '2026-12-01T08:00:00Z',
    } as Profile;
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: meFixture({ preferences: preferencesFixture({ unit_system: 'imperial' }) }) }),
      'GET /api/profile': () => ({ status: 200, body: { profile } }),
    });
    renderAt('/profil');
    await screen.findByTestId('profile-kcal');
    expect(screen.getByText(/^5\sft 11\sin$/)).toBeInTheDocument();
    expect(formatQuantity('height', 180, 0)).toMatch(/5\sft 11\sin/);
    expect(screen.getByText(/^176,4\slb$/)).toBeInTheDocument();
    expect(screen.getByTestId('profile-kcal')).toHaveTextContent('kcal');
  });
});

describe('Batch cooking sur PC', () => {
  it('plan et liste des courses côte à côte (≥ 1024 px), onglet « Courses » fusionné', async () => {
    media = mockMatchMedia({ width: 1440 });
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => ({ status: 200, body: plan() }),
    });
    renderAt('/nutrition/batch/7?onglet=shopping');
    const both = await screen.findByTestId('batch-plan-shopping');
    expect(within(both).getAllByTestId('batch-plan-item').length).toBeGreaterThan(0);
    expect(within(both).getAllByTestId('shopping-item').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('batch-tab-shopping')).not.toBeInTheDocument();
    expect(screen.getByTestId('batch-tab-plan')).toHaveTextContent('Plan et courses');
  });

  it('téléphone : onglets séparés', async () => {
    media = mockMatchMedia({ width: 390 });
    mockApi({
      'GET /api/auth/me': ME,
      'GET /api/batch/kitchen': () => ({ status: 200, body: KITCHEN }),
      'GET /api/batch/plans/7': () => ({ status: 200, body: plan() }),
    });
    renderAt('/nutrition/batch/7');
    expect(await screen.findByTestId('batch-tab-shopping')).toBeInTheDocument();
    expect(screen.queryByTestId('batch-plan-shopping')).not.toBeInTheDocument();
  });
});

describe('Traductions des libellés hors composants', () => {
  it('rappels et périodes suivent la langue (repli français si clé absente)', async () => {
    expect(formatDays([1, 3, 5])).toBe('Lun, Mer, Ven');
    expect(formatTime('07:30')).toBe('7 h 30');
    expect(formatPeriod('2026-12-07', 4)).toMatch(/^du 7 déc.* au 10 déc/);
    await i18n.changeLanguage('en-XA');
    // Pseudo-langue : texte transformé mais toujours rendu (aucune clé brute).
    expect(formatDays([1, 2, 3, 4, 5, 6, 7])).not.toContain('profile:');
    expect(formatPeriod('2026-12-07', 1)).not.toContain('batch:');
  });
});

describe('Super admin : onglets au clavier, tableau des comptes sur PC', () => {
  const SUPER = meFixture({ user: { role: 'superadmin' } });
  const USER: AdminUser = {
    ...userFixture({ id: 9, username: 'marc', display_name: 'Marc', email: 'marc@example.ch' }),
    status: 'active',
    last_login_at: null,
    ai_daily_limit: null,
    ai_used_today: 0,
    access_email: null,
  };

  it('flèches : focus et sélection de l’onglet suivant (tabindex mobile)', async () => {
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: SUPER }),
      'GET /api/superadmin/stats': () => ({ status: 500, body: { error: { code: 'X', message: 'Erreur' } } }),
      'GET /api/superadmin/health': () => ({ status: 200, body: {} }),
      'GET /api/superadmin/settings': () => ({ status: 500, body: { error: { code: 'X', message: 'Erreur' } } }),
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    const first = await screen.findByTestId('sa-tab-dashboard');
    expect(first).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('sa-tab-settings')).toHaveAttribute('tabindex', '-1');
    first.focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByTestId('sa-tab-settings')).toHaveFocus();
    expect(screen.getByTestId('sa-tab-settings')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(screen.getByTestId('sa-tab-audit')).toHaveFocus();
  });

  it('PC : tableau accessible (région défilable au clavier), e-mail et badge « Soutien »', async () => {
    media = mockMatchMedia({ width: 1440 });
    mockApi({
      'GET /api/auth/me': () => ({ status: 200, body: SUPER }),
      'GET /api/superadmin/stats': () => ({ status: 500, body: { error: { code: 'X', message: 'Erreur' } } }),
      'GET /api/superadmin/health': () => ({ status: 200, body: {} }),
      'GET /api/superadmin/users': () => ({ status: 200, body: [{ ...USER, supporter_until: '2099-01-01T00:00:00Z' }] }),
    });
    const user = userEvent.setup();
    renderAt('/superadmin');
    await user.click(await screen.findByTestId('sa-tab-users'));
    const table = await screen.findByTestId('admin-users-table');
    expect(table).toHaveAttribute('tabindex', '0');
    expect(table).toHaveAttribute('role', 'region');
    const row = within(table).getByTestId('sa-user-item');
    expect(row).toHaveTextContent('marc@example.ch');
    await waitFor(() => expect(table).toHaveTextContent('Soutien'));
    // Pas de colonne IA côté super admin (aucune donnée d'usage personnelle superflue).
    expect(within(table).queryByText('IA aujourd’hui')).not.toBeInTheDocument();
  });
});
