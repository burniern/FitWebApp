/** Rythme de perte / prise : libellé, options et conseil dans l'unité de l'utilisateur (phase 13, impérial). */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { setPreferences } from '../../lib/preferences';
import { EMPTY_DRAFT } from '../../lib/profile';
import { GoalField } from './ProfileFields';

describe('GoalField selon les unités', () => {
  it('métrique : kg par semaine', () => {
    render(<GoalField draft={{ ...EMPTY_DRAFT, goal: 'lose', weekly_rate_kg: 0.5 }} errors={{}} onChange={() => undefined} />);
    expect(screen.getByText('Rythme de perte (kg par semaine)')).toBeInTheDocument();
    expect(screen.getByText(/^0,5\skg par semaine est un bon compromis/)).toBeInTheDocument();
  });

  it('impérial : lb par semaine, options converties, aucune mention de kg', () => {
    setPreferences({ unit_system: 'imperial' });
    const { container } = render(<GoalField draft={{ ...EMPTY_DRAFT, goal: 'lose', weekly_rate_kg: 0.5 }} errors={{}} onChange={() => undefined} />);
    expect(screen.getByText('Rythme de perte (lb par semaine)')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '1,1' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/^1,1\slb par semaine est un bon compromis/)).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/\bkg\b/);
  });
});
