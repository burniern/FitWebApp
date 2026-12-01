import { forwardRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { formatNumber, parseDecimal } from '../lib/format';
import { Input, type InputProps } from './Input';

export interface NumberFieldProps
  extends Omit<InputProps, 'value' | 'onChange' | 'type' | 'inputMode' | 'defaultValue'> {
  value: number | null;
  onChange: (value: number | null) => void;
  /** Nombre max de décimales à l'affichage d'une valeur externe. */
  decimals?: number;
  /** Unité affichée à droite (ex. « kg »). */
  unit?: ReactNode;
  /** Autorise les entiers seulement (clavier numérique). */
  integer?: boolean;
}

function toText(value: number | null, decimals: number): string {
  // Pas de séparateur de milliers dans un champ de saisie.
  return value === null ? '' : formatNumber(value, decimals).replace(/[^\d,.-]/g, '');
}

/**
 * Champ numérique : clavier décimal iOS (`inputMode="decimal"`), accepte « 72,5 » comme « 72.5 ».
 * Garde le texte saisi tel quel tant qu'il correspond à la valeur (pour permettre « 72, »).
 */
export const NumberField = forwardRef<HTMLInputElement, NumberFieldProps>(function NumberField(
  { value, onChange, decimals = 2, unit, integer, onBlur, ...rest },
  ref,
) {
  const [text, setText] = useState(() => toText(value, decimals));
  const lastEmitted = useRef<number | null>(value);

  useEffect(() => {
    // Valeur modifiée de l'extérieur → resynchroniser le texte.
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setText(toText(value, decimals));
    }
  }, [value, decimals]);

  return (
    <Input
      ref={ref}
      type="text"
      inputMode={integer ? 'numeric' : 'decimal'}
      autoComplete="off"
      enterKeyHint="done"
      value={text}
      suffix={unit}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^[-\d\s.,'’]*$/.test(raw)) return; // ignore les caractères non numériques
        setText(raw);
        let parsed = parseDecimal(raw);
        if (parsed !== null && integer) parsed = Math.trunc(parsed);
        lastEmitted.current = parsed;
        onChange(parsed);
      }}
      onBlur={(e) => {
        setText(toText(lastEmitted.current, decimals));
        onBlur?.(e);
      }}
      {...rest}
    />
  );
});
