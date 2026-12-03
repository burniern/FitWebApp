import { cn } from '../lib/cn';

interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Libellé accessible (obligatoire : l'interrupteur n'a pas de texte visible). */
  label: string;
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** Interrupteur accessible (role="switch"), zone tactile de 48 × 56 px autour d'une piste de 51 × 31 px. */
export function Switch({ checked, onChange, label, disabled, className, 'data-testid': testId }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      className={cn(
        'inline-flex min-h-touch min-w-[56px] shrink-0 items-center justify-center rounded-full disabled:opacity-50',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-block h-[31px] w-[51px] rounded-full transition-colors',
          checked ? 'bg-accent-fill' : 'bg-border',
        )}
      >
        <span
          className={cn(
            'absolute left-0 top-[2px] h-[27px] w-[27px] rounded-full shadow shadow-black/40 transition-transform',
            checked ? 'translate-x-[22px] bg-bg' : 'translate-x-[2px] bg-text',
          )}
        />
      </span>
    </button>
  );
}
