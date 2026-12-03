import { useTranslation } from 'react-i18next';
import { forwardRef, useEffect, useRef } from 'react';
import { normalizeOtp } from '../../lib/accountRules';
import { cn } from '../../lib/cn';

interface OtpInputProps {
  value: string;
  onChange: (v: string) => void;
  /** Appelé dès que 6 chiffres sont saisis (frappe, collage ou remplissage automatique iOS). */
  onComplete?: (code: string) => void;
  label?: string;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
  testId?: string;
  id?: string;
}

/**
 * Code à 6 chiffres : un seul champ (clavier numérique, `one-time-code` pour la suggestion iOS, collage
 * « 123 456 » accepté). Les 6 cases sont dessinées par-dessus pour la lisibilité.
 */
export const OtpInput = forwardRef<HTMLInputElement, OtpInputProps>(function OtpInput(
  { value, onChange, onComplete, label, error, disabled, autoFocus, testId, id = 'otp' },
  ref,
) {
  const { t } = useTranslation('auth');
  const lastCompleted = useRef<string | null>(null);
  useEffect(() => {
    if (value.length === 6 && value !== lastCompleted.current) {
      lastCompleted.current = value;
      onComplete?.(value);
    }
    if (value.length < 6) lastCompleted.current = null;
  }, [value, onComplete]);

  const digits = value.padEnd(6, ' ').split('');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        {label ?? t('otp.label')}
      </label>
      <div className="relative">
        <input
          ref={ref}
          id={id}
          data-testid={testId}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={14}
          enterKeyHint="done"
          autoFocus={autoFocus}
          disabled={disabled}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onChange={(e) => onChange(normalizeOtp(e.target.value))}
          className="peer absolute inset-0 h-full w-full cursor-text bg-transparent text-base text-transparent caret-transparent opacity-[0.01] focus:outline-none"
        />
        <div aria-hidden="true" className="pointer-events-none grid grid-cols-6 gap-2">
          {digits.map((d, i) => (
            <span
              key={i}
              className={cn(
                'flex h-14 items-center justify-center rounded-xl border bg-surface2 text-2xl font-bold tabular-nums',
                error ? 'border-danger' : i === Math.min(value.length, 5) ? 'border-accent' : 'border-border',
              )}
            >
              {d.trim()}
            </span>
          ))}
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
});
