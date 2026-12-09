/** Phase 20 : étirements guidés après la séance, records au poids du corps. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { PersonalRecord } from '@shared/types';
import { mockApi } from '../../../test/mockApi';
import { recordCells } from '../../progress/RecordsTab';
import { StretchFlow } from './StretchFlow';
import { recordValueText } from './SummaryPage';

const exercise = (id: string, name: string) => ({
  id, name, name_en: name, category: 'stretching', level: 'beginner', force: null, mechanic: null, equipment: 'body only',
  primary_muscles: ['chest'], secondary_muscles: [], instructions: ['Respirez calmement.'], instructions_lang: 'fr', images: [], custom: false,
  measure: 'time', loadable: false,
});

afterEach(() => vi.unstubAllGlobals());

function renderFlow(worked: Record<string, number>) {
  mockApi({
    'GET /api/exercises/FWA_Chest_Doorway_Stretch': () => ({ status: 200, body: exercise('FWA_Chest_Doorway_Stretch', 'Étirement des pectoraux') }),
    'GET /api/exercises/FWA_Quad_Stretch_Standing': () => ({ status: 200, body: exercise('FWA_Quad_Stretch_Standing', 'Étirement des quadriceps') }),
  });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <StretchFlow worked={worked} />
    </QueryClientProvider>,
  );
}

describe('StretchFlow', () => {
  it('propose les étirements des muscles travaillés et se parcourt étape par étape', async () => {
    const user = userEvent.setup();
    renderFlow({ chest: 4, quadriceps: 2 });
    expect(screen.getByTestId('stretch-offer')).toHaveTextContent('2 étirements');
    await user.click(screen.getByTestId('stretch-start'));
    expect(await screen.findByText('Étirement des pectoraux')).toBeInTheDocument();
    expect(screen.getByTestId('stretch-position')).toHaveTextContent('Étirement 1 sur 2');
    await user.click(screen.getByTestId('stretch-next'));
    // Étirement des quadriceps : un côté puis l'autre.
    expect(await screen.findByText('Étirement des quadriceps')).toBeInTheDocument();
    expect(screen.getByTestId('stretch-position')).toHaveTextContent('Côté 1 sur 2');
    await user.click(screen.getByTestId('stretch-next'));
    expect(screen.getByTestId('stretch-position')).toHaveTextContent('Côté 2 sur 2');
    await user.click(screen.getByTestId('stretch-next'));
    expect(screen.getByTestId('stretch-done')).toBeInTheDocument();
  });

  it('peut être ignoré, et rien n’est proposé sans muscle connu', async () => {
    const user = userEvent.setup();
    const { unmount } = renderFlow({ chest: 1 });
    await user.click(screen.getByTestId('stretch-skip-all'));
    expect(screen.queryByTestId('stretch-offer')).toBeNull();
    unmount();
    renderFlow({});
    expect(screen.queryByTestId('stretch-offer')).toBeNull();
  });
});

describe('records au poids du corps', () => {
  const base: PersonalRecord = {
    exercise_id: 'FWA_Pushup', exercise_name: 'Pompes', max_weight_kg: 0, max_weight_reps: 0, max_weight_date: '2026-12-01',
    best_e1rm_kg: 0, best_e1rm_date: '2026-12-01', best_volume_kg: 0, best_volume_date: '2026-12-01',
    max_reps: 25, max_reps_date: '2026-12-05', max_duration_s: null, max_duration_date: null,
  };

  it('affiche répétitions et tenue sans cases de charge vides', () => {
    expect(recordCells(base).map((c) => [c.key, c.value])).toEqual([['reps', '25']]);
    const plank = { ...base, max_reps: null, max_reps_date: null, max_duration_s: 95, max_duration_date: '2026-12-06' };
    expect(recordCells(plank).map((c) => [c.key, c.value])).toEqual([['hold', '1 min 35 s']]);
    expect(recordCells({ ...base, max_weight_kg: 60, max_weight_reps: 8, best_e1rm_kg: 76, best_volume_kg: 1440 }).map((c) => c.key)).toEqual([
      'load', 'e1rm', 'volume', 'reps',
    ]);
  });

  it('formate les records battus du récapitulatif', () => {
    expect(recordValueText({ kind: 'reps', value: 25 }, (n) => `${n} rép.`)).toBe('25 rép.');
    expect(recordValueText({ kind: 'duration', value: 60 }, String)).toBe('1 min');
  });
});
