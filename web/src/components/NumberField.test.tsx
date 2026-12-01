import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NumberField } from './NumberField';

function Harness({ onValue, initial = null }: { onValue: (v: number | null) => void; initial?: number | null }) {
  const [v, setV] = useState<number | null>(initial);
  return (
    <NumberField
      label="Poids"
      unit="kg"
      value={v}
      onChange={(n) => {
        setV(n);
        onValue(n);
      }}
    />
  );
}

describe('NumberField', () => {
  it('utilise le clavier décimal et accepte la virgule', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('Poids');
    expect(input).toHaveAttribute('inputmode', 'decimal');
    await userEvent.type(input, '72,5');
    expect(input).toHaveValue('72,5');
    expect(onValue).toHaveBeenLastCalledWith(72.5);
  });

  it('garde « 72, » pendant la saisie puis normalise au blur', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('Poids');
    await userEvent.type(input, '72,');
    expect(input).toHaveValue('72,');
    expect(onValue).toHaveBeenLastCalledWith(72);
    await userEvent.tab();
    expect(input).toHaveValue('72');
  });

  it('ignore les lettres et affiche la valeur initiale au format fr-CH', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} initial={80.25} />);
    const input = screen.getByLabelText('Poids');
    expect(input).toHaveValue('80,25');
    await userEvent.type(input, 'a');
    expect(input).toHaveValue('80,25');
    expect(onValue).not.toHaveBeenCalled();
  });
});
