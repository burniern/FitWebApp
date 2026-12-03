import { useId, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { Link, type LinkProps } from 'react-router-dom';
import { Spinner } from '../../../components';
import { cn } from '../../../lib/cn';

interface ChipGroupProps<T extends string> {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  /** Choix unique : `value` est la valeur sélectionnée ; choix multiple : tableau. */
  value: T | ReadonlyArray<T> | null;
  onToggle: (value: T) => void;
  multiple?: boolean;
  testIdPrefix?: string;
  className?: string;
}

/** Groupe de puces sélectionnables (cibles ≥ 48 px), unique (radio) ou multiple (cases). */
export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onToggle,
  multiple,
  testIdPrefix,
  className,
}: ChipGroupProps<T>) {
  const labelId = useId();
  const isOn = (v: T) => (Array.isArray(value) ? value.includes(v) : value === v);
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <span id={labelId} className="text-sm font-medium text-muted">
        {label}
      </span>
      <div role={multiple ? 'group' : 'radiogroup'} aria-labelledby={labelId} className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = isOn(o.value);
          return (
            <button
              key={o.value}
              type="button"
              role={multiple ? 'checkbox' : 'radio'}
              aria-checked={on}
              data-testid={testIdPrefix ? `${testIdPrefix}-${o.value}` : undefined}
              onClick={() => onToggle(o.value)}
              className={cn(
                'min-h-touch rounded-xl border px-4 text-base font-medium transition-colors',
                on ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2 text-text active:bg-border',
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label: string;
}

export function TextArea({ label, id, className, ...rest }: TextAreaProps) {
  const autoId = useId();
  const tid = id ?? autoId;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={tid} className="text-sm font-medium text-muted">
        {label}
      </label>
      <textarea
        id={tid}
        rows={3}
        className="min-h-[96px] w-full rounded-xl border border-border bg-surface2 px-4 py-3 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
        {...rest}
      />
    </div>
  );
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'accent' }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-md px-2 py-0.5 text-xs font-semibold',
        tone === 'accent' ? 'bg-accent/15 text-accent' : 'bg-surface2 text-muted',
      )}
    >
      {children}
    </span>
  );
}

export function LoadingBlock() {
  return (
    <div className="flex justify-center py-16 text-accent">
      <Spinner size={32} />
    </div>
  );
}

/** Lien en forme de bouton (navigation). */
export function LinkButton({
  variant = 'secondary',
  className,
  ...rest
}: LinkProps & { variant?: 'primary' | 'secondary' }) {
  return (
    <Link
      className={cn(
        'inline-flex min-h-touch items-center justify-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors',
        variant === 'primary' ? 'bg-accent-fill text-on-accent active:bg-accent-fill/80' : 'border border-border bg-surface2 text-text active:bg-border',
        className,
      )}
      {...rest}
    />
  );
}

/** Style d'un bouton d'action collé en bas de l'écran, au-dessus de la barre de navigation. */
export const STICKY_BOTTOM = { bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' } as const;
