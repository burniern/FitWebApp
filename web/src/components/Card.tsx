import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '../lib/cn';

interface CardProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title?: ReactNode;
  action?: ReactNode;
  padded?: boolean;
}

export function Card({ title, action, padded = true, className, children, ...rest }: CardProps) {
  return (
    <section className={cn('rounded-2xl border border-divider bg-surface', padded && 'p-4', className)} {...rest}>
      {(title || action) && (
        <header className={cn('mb-3 flex flex-wrap items-center justify-between gap-2', !padded && 'px-4')}>
          {title && <h2 className="text-base font-semibold text-text">{title}</h2>}
          {action}
        </header>
      )}
      {children}
    </section>
  );
}
