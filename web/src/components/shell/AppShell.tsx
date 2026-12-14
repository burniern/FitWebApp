import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMe } from '../../api/hooks';
import { cn } from '../../lib/cn';
import { useBreakpoint } from '../../lib/useBreakpoint';
import { profileSubsections, SECTIONS } from './navigation';

/**
 * Coquille responsive de l'application connectée :
 * - < 640 px : barre de navigation basse (5 onglets, safe-area) ;
 * - 640–1023 px : rail vertical de 80 px ;
 * - ≥ 1024 px : barre latérale de 240 px avec les sous-sections du Profil.
 * Le contenu est centré (42rem par défaut, 1280 px si la page l'élargit avec `useWideLayout()`).
 */
export function AppShell({ children }: { children: ReactNode }) {
  const bp = useBreakpoint();
  const { t } = useTranslation();
  const [wide, setWide] = useState(false);
  return (
    <WideLayoutContext.Provider value={setWide}>
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-[70] focus:rounded-xl focus:bg-surface focus:px-4 focus:py-3"
      >
        {t('nav.skipToContent')}
      </a>
      {/* Masque le contenu qui défile sous la barre d'état iOS (status bar translucide). */}
      <div aria-hidden="true" className="fixed inset-x-0 top-0 z-30 bg-bg" style={{ height: 'var(--safe-top)' }} />
      {bp === 'tablet' && <NavRail />}
      {bp === 'desktop' && <Sidebar />}
      <div
        className={cn(bp === 'tablet' && 'ps-rail', bp === 'desktop' && 'ps-sidebar')}
        data-testid="app-shell"
        data-layout={bp}
      >
        <main
          id="contenu"
          tabIndex={-1}
          className={cn(
            'pb-nav mx-auto min-h-[100dvh] px-4 focus:outline-none',
            bp === 'mobile' ? 'max-w-lg' : wide ? 'max-w-wide sm:px-6' : 'max-w-content sm:px-6',
          )}
        >
          {children}
        </main>
      </div>
      {bp === 'mobile' && <BottomNav />}
    </WideLayoutContext.Provider>
  );
}

const WideLayoutContext = createContext<((wide: boolean) => void) | null>(null);

/** Page en pleine largeur (1280 px max, grilles) sur tablette et PC ; sans effet sur mobile. */
export function useWideLayout(enabled = true): void {
  const set = useContext(WideLayoutContext);
  useEffect(() => {
    if (!set || !enabled) return;
    set(true);
    return () => set(false);
  }, [set, enabled]);
}

/** Taille de police racine à partir de laquelle la barre basse n'affiche plus que les icônes. */
export const COMPACT_NAV_ROOT_PX = 24;

/** Barre de navigation basse à 5 onglets (respecte safe-area-inset-bottom). */
export function BottomNav() {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  // Phase 22 : texte du système très agrandi (≥ 150 %, racine ≥ 24 px) → icônes seules, libellés réservés aux
  // lecteurs d'écran : rien ne déborde ni ne se coupe sur un iPhone de 390 px, même à 200 %.
  const [compact, setCompact] = useState(false);
  // Hauteur réelle de la barre (libellés sur deux lignes en grand confort ou avec un texte agrandi) : l'espace réservé
  // sous le contenu (`pb-nav`) et sous les barres collantes suit, le bas d'une page longue n'est jamais masqué.
  useLayoutEffect(() => {
    const el = list.current;
    const root = document.documentElement;
    setCompact(parseFloat(getComputedStyle(root).fontSize) >= COMPACT_NAV_ROOT_PX);
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      root.style.setProperty('--nav-height', `${Math.ceil(el.getBoundingClientRect().height)}px`);
      setCompact(parseFloat(getComputedStyle(root).fontSize) >= COMPACT_NAV_ROOT_PX);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--nav-height');
    };
  }, []);
  return (
    <nav
      aria-label={t('nav.main')}
      className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-divider bg-bg/95 backdrop-blur"
      style={{ paddingLeft: 'var(--safe-left)', paddingRight: 'var(--safe-right)' }}
      data-testid="bottom-nav"
      data-compact={compact ? 'true' : undefined}
    >
      <ul ref={list} className="mx-auto flex max-w-lg items-stretch" style={{ minHeight: 'var(--nav-base)' }}>
        {SECTIONS.map(({ to, label, testId, Icon, end }) => (
          <li key={to} className="min-w-0 flex-1">
            <NavLink
              to={to}
              end={end}
              data-testid={testId}
              className={({ isActive }) =>
                cn(
                  'flex h-full min-h-touch flex-col items-center justify-center gap-0.5 px-0.5 text-2xs font-medium transition-colors',
                  isActive ? 'text-accent' : 'text-muted hover:text-text active:text-text',
                )
              }
            >
              <Icon size={compact ? 28 : 24} />
              <span className={compact ? 'sr-only' : 'line-clamp-2 max-w-full hyphens-auto break-words text-center leading-tight'}>
                {t(`nav.${label}`)}
              </span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** Rail vertical (tablette) : icônes + libellés courts. */
export function NavRail() {
  const { t } = useTranslation();
  return (
    <nav
      aria-label={t('nav.main')}
      className="fixed inset-y-0 start-0 z-30 flex w-rail flex-col items-stretch gap-1 border-e border-divider bg-surface px-0.5"
      style={{
        paddingTop: 'calc(var(--safe-top) + 12px)',
        paddingBottom: 'calc(var(--safe-bottom) + 12px)',
        paddingLeft: 'max(2px, var(--safe-left))',
      }}
      data-testid="nav-rail"
    >
      {SECTIONS.map(({ to, label, testId, Icon, end }) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          data-testid={testId}
          className={({ isActive }) =>
            cn(
              'flex min-h-[4rem] flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 text-center text-2xs font-medium tracking-tight transition-colors',
              isActive ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-surface2 hover:text-text',
            )
          }
        >
          <Icon size={24} />
          <span className="w-full hyphens-auto break-words leading-tight">{t(`nav.${label}`)}</span>
        </NavLink>
      ))}
    </nav>
  );
}

/** Barre latérale (PC) : sections + sous-sections du Profil selon le rôle. */
export function Sidebar() {
  const { t } = useTranslation();
  const me = useMe();
  const subsections = profileSubsections(me.data?.user?.role);
  const linkClass = (isActive: boolean) =>
    cn(
      'flex min-h-touch items-center gap-3 rounded-xl px-3 font-medium transition-colors',
      isActive ? 'bg-accent/15 text-accent' : 'text-text hover:bg-surface2',
    );
  return (
    <nav
      aria-label={t('nav.main')}
      className="fixed inset-y-0 start-0 z-30 flex w-sidebar flex-col gap-1 overflow-y-auto border-e border-divider bg-surface px-3"
      style={{ paddingTop: 'calc(var(--safe-top) + 16px)', paddingBottom: 'calc(var(--safe-bottom) + 16px)' }}
      data-testid="nav-sidebar"
    >
      <p className="mb-3 px-3 text-xl font-bold tracking-tight">
        {t('appName')}
        <span className="text-accent">.</span>
      </p>
      <ul className="flex flex-col gap-1">
        {SECTIONS.map(({ to, label, testId, Icon, end }) => (
          <li key={to}>
            <NavLink to={to} end={end} data-testid={testId} className={({ isActive }) => linkClass(isActive)}>
              <Icon size={22} />
              <span className="truncate">{t(`nav.${label}`)}</span>
            </NavLink>
          </li>
        ))}
      </ul>
      <p className="mb-1 mt-5 px-3 text-xs font-semibold uppercase tracking-wide text-muted" id="nav-profile-sections">
        {t('nav.profileSections')}
      </p>
      <ul className="flex flex-col gap-0.5" aria-labelledby="nav-profile-sections">
        {subsections.map(({ to, label, testId, Icon }) => (
          <li key={to}>
            <NavLink to={to} data-testid={testId} className={({ isActive }) => cn(linkClass(isActive), 'text-sm')}>
              <Icon size={20} />
              <span className="truncate">{t(`nav.${label}`)}</span>
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
