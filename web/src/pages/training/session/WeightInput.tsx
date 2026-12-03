import { useRef } from 'react';
import { usePreferences } from '../../../lib/preferences';
import { unitPreferencesOf } from '../../../lib/units';
import { fromWeightInput, toWeightInput, weightInputDecimals } from '../../../lib/weight';
import { NumInput, type NumInputProps } from './NumInput';

interface WeightInputProps extends Omit<NumInputProps, 'value' | 'onChange' | 'decimals' | 'max'> {
  /** Charge en kg (stockage), null si vide. */
  valueKg: number | null;
  /** Reçoit la charge convertie en kg. */
  onChangeKg: (kg: number | null) => void;
  /** Maximum en kg. */
  maxKg?: number;
}

/**
 * Champ de charge dans l'unité de l'utilisateur (kg ou lb) qui émet toujours des kg. Anti-dérive : tant que la
 * valeur reçue est celle qui vient d'être émise, on réaffiche le texte saisi (137,8 lb reste 137,8 et non 138).
 */
export function WeightInput({ valueKg, onChangeKg, maxKg = 1000, ...rest }: WeightInputProps) {
  const units = unitPreferencesOf(usePreferences());
  const last = useRef<{ kg: number | null; display: number | null; system: string } | null>(null);
  const display =
    last.current && last.current.kg === valueKg && last.current.system === units.system ? last.current.display : toWeightInput(valueKg, units);
  const maxDisplay = toWeightInput(maxKg, units) ?? maxKg;
  return (
    <NumInput
      {...rest}
      value={display}
      decimals={weightInputDecimals(units)}
      max={maxDisplay}
      onChange={(v) => {
        const kg = fromWeightInput(v, units);
        last.current = { kg, display: v, system: units.system };
        onChangeKg(kg);
      }}
    />
  );
}
