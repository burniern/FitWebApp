import type { ReactNode } from 'react';

/** Mise en page commune des pages publiques (inscription, invitation, réinitialisation, consentement). */
export function PublicShell({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col gap-5 px-5 pb-safe pt-safe">
      <header className="flex flex-col items-center gap-3 pt-8 text-center">
        <img src="/favicon.svg" alt="" width={64} height={64} className="rounded-2xl" />
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="text-muted">{subtitle}</div>}
      </header>
      {children}
    </main>
  );
}
