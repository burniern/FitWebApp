import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { IconCheck, IconClose } from '../icons';

interface ChipProps {
  selected: boolean;
  onToggle: () => void;
  children: ReactNode;
  'data-testid'?: string;
  disabled?: boolean;
}

/** Puce à bascule (aria-pressed), cible ≥ 48 px. */
export function Chip({ selected, onToggle, children, disabled, 'data-testid': testId }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onToggle}
      disabled={disabled}
      data-testid={testId}
      className={cn(
        'inline-flex min-h-touch items-center gap-1.5 rounded-full border px-4 text-base font-medium transition-colors disabled:opacity-50',
        selected ? 'border-accent bg-accent/15 text-accent' : 'border-border bg-surface2 text-text active:bg-border',
      )}
    >
      {selected && <IconCheck size={18} />}
      {children}
    </button>
  );
}

/** Mot-clé saisi (exclusion, envie) avec bouton de suppression. */
export function TagChip({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <span className="inline-flex min-h-[40px] items-center gap-1 rounded-full bg-surface2 ps-4 text-base">
      <span className="max-w-[14rem] truncate">{label}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Retirer « ${label} »`}
        className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted active:bg-border"
      >
        <IconClose size={18} />
      </button>
    </span>
  );
}
