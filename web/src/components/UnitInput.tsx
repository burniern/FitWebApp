import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreferences } from '../lib/preferences';
import {
  cmToFtIn,
  defaultDecimals,
  displayUnit,
  ftInToCm,
  fromDisplay,
  roundTo,
  toDisplay,
  unitPreferencesOf,
  type Quantity,
} from '../lib/units';
import { NumberField, type NumberFieldProps } from './NumberField';

export interface UnitInputProps extends Omit<NumberFieldProps, 'value' | 'onChange' | 'unit' | 'decimals'> {
  /** Grandeur : poids, longueur (mensurations), taille, volume, énergie, température. */
  quantity: Quantity;
  /** Valeur MÉTRIQUE (kg, cm, ml, kcal, °C), null si vide. */
  value: number | null;
  /** Reçoit la valeur convertie en MÉTRIQUE (stockage), null si vide ou invalide. */
  onChange: (metric: number | null) => void;
  /** Décimales affichées (par défaut selon la grandeur et l'unité). */
  decimals?: number;
  label?: ReactNode;
}

/**
 * Champ numérique dans l'unité de l'utilisateur (kg/lb, cm/in, ml/fl oz, kcal/kJ, °C/°F) qui émet toujours
 * la valeur métrique. La taille en impérial se saisit en pieds + pouces (deux champs).
 * Pas de dérive à l'aller-retour : une valeur reçue identique à la dernière émise ne réécrit pas la saisie.
 */
export function UnitInput({ quantity, value, onChange, decimals, ...rest }: UnitInputProps) {
  const prefs = usePreferences();
  const units = unitPreferencesOf(prefs);
  if (quantity === 'height' && units.system === 'imperial') {
    return (
      <FeetInchesInput
        value={value}
        onChange={onChange}
        label={rest.label}
        error={rest.error}
        testId={rest['data-testid' as keyof typeof rest] as string | undefined}
      />
    );
  }
  const d = decimals ?? defaultDecimals(quantity, units);
  return (
    <ConvertedField
      key={`${units.system}-${units.energy}`}
      quantity={quantity}
      value={value}
      onChange={onChange}
      decimals={d}
      unit={displayUnit(quantity, units)}
      convertIn={(m) => roundTo(toDisplay(quantity, m, units), d)}
      convertOut={(v) => fromDisplay(quantity, v, units)}
      {...rest}
    />
  );
}

function ConvertedField({
  value,
  onChange,
  convertIn,
  convertOut,
  quantity: _q,
  ...rest
}: Omit<UnitInputProps, 'decimals'> & {
  decimals: number;
  unit: string;
  convertIn: (metric: number) => number;
  convertOut: (display: number) => number;
}) {
  // Valeur affichée (unité de l'utilisateur) + dernière valeur métrique émise (anti-dérive).
  const lastMetric = useRef<number | null>(value);
  const [display, setDisplay] = useState<number | null>(value === null ? null : convertIn(value));
  useEffect(() => {
    if (value === lastMetric.current) return;
    lastMetric.current = value;
    setDisplay(value === null ? null : convertIn(value));
  }, [value, convertIn]);
  return (
    <NumberField
      value={display}
      onChange={(v) => {
        setDisplay(v);
        const metric = v === null ? null : convertOut(v);
        lastMetric.current = metric;
        onChange(metric);
      }}
      {...rest}
    />
  );
}

/** Taille en pieds + pouces (impérial) → centimètres. */
function FeetInchesInput({
  value,
  onChange,
  label,
  error,
  testId,
}: {
  value: number | null;
  onChange: (cm: number | null) => void;
  label?: ReactNode;
  error?: string | null;
  testId?: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const initial = value === null ? null : cmToFtIn(value);
  const [ft, setFt] = useState<number | null>(initial?.ft ?? null);
  const [inches, setInches] = useState<number | null>(initial?.in ?? null);
  const lastMetric = useRef<number | null>(value);
  useEffect(() => {
    if (value === lastMetric.current) return;
    lastMetric.current = value;
    const v = value === null ? null : cmToFtIn(value);
    setFt(v?.ft ?? null);
    setInches(v?.in ?? null);
  }, [value]);
  const emit = (f: number | null, i: number | null) => {
    const metric = f === null && i === null ? null : ftInToCm(f ?? 0, i ?? 0);
    lastMetric.current = metric;
    onChange(metric);
  };
  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={error ? `${id}-error` : undefined}>
      {label && <legend className="mb-1.5 text-sm font-medium text-muted">{label}</legend>}
      <div className="grid grid-cols-2 gap-2">
        <NumberField
          value={ft}
          integer
          unit={t('units.ft')}
          aria-label={t('units.ft')}
          data-testid={testId ? `${testId}-ft` : undefined}
          onChange={(v) => {
            setFt(v);
            emit(v, inches);
          }}
        />
        <NumberField
          value={inches}
          decimals={1}
          unit={t('units.in')}
          aria-label={t('units.in')}
          data-testid={testId ? `${testId}-in` : undefined}
          onChange={(v) => {
            setInches(v);
            emit(ft, v);
          }}
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </fieldset>
  );
}
