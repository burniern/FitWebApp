import { NavLink } from 'react-router-dom';
import type { ComponentType } from 'react';
import { cn } from '../lib/cn';
import { IconJournal, IconProfile, IconProgress, IconToday, IconTraining } from './icons';

interface Tab {
  to: string;
  label: string;
  testId: string;
  Icon: ComponentType<{ size?: number }>;
  end?: boolean;
}

export const TABS: ReadonlyArray<Tab> = [
  { to: '/', label: "Aujourd'hui", testId: 'nav-today', Icon: IconToday, end: true },
  { to: '/journal', label: 'Journal', testId: 'nav-journal', Icon: IconJournal },
  { to: '/entrainement', label: 'Entraînement', testId: 'nav-training', Icon: IconTraining },
  { to: '/progres', label: 'Progrès', testId: 'nav-progress', Icon: IconProgress },
  { to: '/profil', label: 'Profil', testId: 'nav-profile', Icon: IconProfile },
];

/** Barre de navigation basse à 5 onglets (respecte safe-area-inset-bottom). */
export function BottomNav() {
  return (
    <nav
      aria-label="Navigation principale"
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border/70 bg-bg/95 backdrop-blur"
      style={{ paddingLeft: 'var(--safe-left)', paddingRight: 'var(--safe-right)' }}
    >
      <ul className="mx-auto flex h-16 max-w-lg items-stretch">
        {TABS.map(({ to, label, testId, Icon, end }) => (
          <li key={to} className="flex-1">
            <NavLink
              to={to}
              end={end}
              data-testid={testId}
              className={({ isActive }) =>
                cn(
                  'flex h-full min-h-[48px] flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors',
                  isActive ? 'text-accent' : 'text-muted active:text-text',
                )
              }
            >
              <Icon size={24} />
              <span className="leading-none">{label}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
