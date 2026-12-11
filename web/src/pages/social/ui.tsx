import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { UseMutationResult } from '@tanstack/react-query';
import { errorMessage } from '../../api/client';
import { Spinner, useToast } from '../../components';
import { IconChevronRight } from '../../components/icons';
import { cn } from '../../lib/cn';

/** Lance une mutation avec un message de réussite (facultatif) et le message d'erreur du serveur. */
export function useRun() {
  const toast = useToast();
  return <T, V>(m: UseMutationResult<T, unknown, V>, v: V, success?: string, after?: (r: T) => void) =>
    m.mutate(v, {
      onSuccess: (r) => {
        if (success) toast.show(success, { variant: 'success' });
        after?.(r);
      },
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });
}

/** Liste encadrée (lignes séparées), avec un titre de section accessible. */
export function ListCard({ title, children, testId, empty }: { title: string; children: ReactNode; testId?: string; empty?: string }) {
  const items = Array.isArray(children) ? children.filter(Boolean) : children ? [children] : [];
  return (
    <section className="flex flex-col gap-2" data-testid={testId}>
      <h2 className="px-1 text-base font-semibold">{title}</h2>
      {items.length === 0 && empty ? (
        <p className="rounded-2xl border border-divider bg-surface px-4 py-3 text-muted">{empty}</p>
      ) : (
        <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">{children}</ul>
      )}
    </section>
  );
}

/** Ligne de liste : texte principal, détail, actions (boutons ≥ 48 px) à droite ou dessous si l'espace manque. */
export function Row({ title, detail, actions, testId }: { title: ReactNode; detail?: ReactNode; actions?: ReactNode; testId?: string }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2" data-testid={testId}>
      <div className="min-w-0 flex-1 py-1">
        <p className="break-words font-medium">{title}</p>
        {detail && <p className="break-words text-sm text-muted">{detail}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </li>
  );
}

/** Ligne cliquable vers une page. */
export function LinkRow({ to, title, detail, icon, testId }: { to: string; title: ReactNode; detail?: ReactNode; icon?: ReactNode; testId?: string }) {
  return (
    <li>
      <Link to={to} data-testid={testId} className="flex min-h-touch-lg items-center gap-3 px-4 py-2 hover:bg-surface2 active:bg-surface2">
        {icon && <span className="shrink-0 text-accent">{icon}</span>}
        <span className="min-w-0 flex-1">
          <span className="block break-words font-medium">{title}</span>
          {detail && <span className="block break-words text-sm text-muted">{detail}</span>}
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

export function Loading() {
  return (
    <div className="flex justify-center py-10 text-accent">
      <Spinner size={32} />
    </div>
  );
}

/** Pastille d'état (texte, jamais la couleur seule). */
export function Pill({ children, tone = 'muted' }: { children: ReactNode; tone?: 'muted' | 'accent' | 'warn' }) {
  return (
    <span
      className={cn(
        'inline-block rounded-full px-2.5 py-0.5 text-sm font-medium',
        tone === 'accent' && 'bg-accent/15 text-accent',
        tone === 'warn' && 'bg-carbs/15 text-carbs',
        tone === 'muted' && 'bg-surface2 text-muted',
      )}
    >
      {children}
    </span>
  );
}

/** Case à cocher native agrandie (cible ≥ 48 px avec son libellé). */
export function CheckRow({
  checked,
  onChange,
  label,
  testId,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  testId?: string;
}) {
  return (
    <label className="flex min-h-touch cursor-pointer items-center gap-3 rounded-xl px-1">
      <input
        type="checkbox"
        className="h-6 w-6 shrink-0 accent-accent"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
      />
      <span className="min-w-0 break-words">{label}</span>
    </label>
  );
}
