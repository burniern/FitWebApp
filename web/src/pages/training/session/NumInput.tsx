import { useEffect, useState } from 'react';
import { formatNumber, parseDecimal } from '../../../lib/format';
import { cn } from '../../../lib/cn';

export interface NumInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  /** Décimales autorisées (0 → entier). */
  decimals: number;
  max: number;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
  /** Taille du texte (classes Tailwind) : `cn` ne fusionne pas les classes, on ne la passe donc pas par className. */
  textClass?: string;
  'data-testid'?: string;
}

const fmt = (v: number | null, decimals: number) => (v === null ? '' : formatNumber(v, decimals).replace(/[’' ]/g, ''));

/** Gros champ numérique (police ≥ 16 px, clavier numérique iOS, virgule décimale acceptée). */
export function NumInput({ value, onChange, decimals, max, ariaLabel, placeholder, className, textClass = 'text-xl', ...rest }: NumInputProps) {
  const [draft, setDraft] = useState<string | null>(null);

  // Valeur modifiée de l'extérieur (boutons ±, propagation) pendant l'édition : on resynchronise.
  useEffect(() => {
    if (draft === null) return;
    const parsed = parseDecimal(draft);
    if ((draft.trim() === '' ? null : parsed) !== value) setDraft(fmt(value, decimals));
  }, [value]);

  return (
    <input
      type="text"
      inputMode={decimals > 0 ? 'decimal' : 'numeric'}
      enterKeyHint="done"
      autoComplete="off"
      aria-label={ariaLabel}
      placeholder={placeholder}
      data-testid={rest['data-testid']}
      value={draft ?? fmt(value, decimals)}
      onFocus={(e) => {
        setDraft(fmt(value, decimals));
        e.currentTarget.select();
      }}
      onBlur={() => setDraft(null)}
      onChange={(e) => {
        const text = e.target.value;
        setDraft(text);
        if (text.trim() === '') {
          onChange(null);
          return;
        }
        const n = parseDecimal(text);
        if (n === null || n < 0) return;
        const factor = 10 ** decimals;
        onChange(Math.min(max, Math.round(n * factor) / factor));
      }}
      className={cn(
        'h-12 w-full min-w-0 border border-border bg-bg px-0 text-center font-bold tabular-nums text-text',
        !className?.includes('rounded-') && 'rounded-lg',
        textClass,
        'placeholder:text-muted/50 focus:border-accent focus:outline-none',
        className,
      )}
    />
  );
}
