import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

interface ChoiceCardProps {
  selected: boolean;
  onSelect: () => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  testId?: string;
  className?: string;
  /** Carte haute et centrée (ex. choix du sexe). */
  large?: boolean;
}

/** Carte sélectionnable (choix exclusif) : bordure accent quand sélectionnée. */
export function ChoiceCard({ selected, onSelect, title, description, icon, testId, className, large }: ChoiceCardProps) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      data-testid={testId}
      onClick={onSelect}
      className={cn(
        'flex w-full min-h-touch-lg rounded-2xl border-2 bg-surface px-4 py-3 text-start transition-colors',
        large ? 'flex-col items-center justify-center gap-2 py-6 text-center' : 'items-center gap-3',
        selected ? 'border-accent bg-accent/10' : 'border-divider active:bg-surface2',
        className,
      )}
    >
      {icon && <span className={cn('shrink-0', selected ? 'text-accent' : 'text-muted')}>{icon}</span>}
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={cn('font-semibold', large ? 'text-xl' : 'text-base')}>{title}</span>
        {description && <span className="text-sm text-muted">{description}</span>}
      </span>
      {!large && (
        <span
          aria-hidden="true"
          className={cn(
            'ms-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2',
            selected ? 'border-accent-fill bg-accent-fill' : 'border-border',
          )}
        >
          {selected && <span className="h-2 w-2 rounded-full bg-bg" />}
        </span>
      )}
    </button>
  );
}
