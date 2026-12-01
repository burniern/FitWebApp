import { cn } from '../lib/cn';

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** Préfixe des data-testid (`<prefix>-<valeur>`). */
  testIdPrefix?: string;
  size?: 'md' | 'sm';
  className?: string;
  /** 'tabs' (onglets) ou 'radio' (choix exclusif dans un formulaire). */
  kind?: 'tabs' | 'radio';
}

/** Sélecteur segmenté (onglets ou choix exclusif), cibles ≥ 44 px. */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  testIdPrefix,
  size = 'md',
  className,
  kind = 'tabs',
}: SegmentedControlProps<T>) {
  const tabs = kind === 'tabs';
  return (
    <div role={tabs ? 'tablist' : 'radiogroup'} aria-label={ariaLabel} className={cn('flex rounded-xl bg-surface2 p-1', className)}>
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role={tabs ? 'tab' : 'radio'}
            aria-selected={tabs ? active : undefined}
            aria-checked={tabs ? undefined : active}
            data-testid={testIdPrefix ? `${testIdPrefix}-${o.value}` : undefined}
            onClick={() => onChange(o.value)}
            className={cn(
              'flex-1 rounded-lg px-2 font-semibold transition-colors',
              size === 'md' ? 'min-h-[44px] text-base' : 'min-h-[40px] text-sm',
              active ? 'bg-surface text-accent shadow shadow-black/30' : 'text-muted active:text-text',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
