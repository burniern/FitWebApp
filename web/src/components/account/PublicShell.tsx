import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { setPreferences, usePreferences } from '../../lib/preferences';
import { ComfortToggle, LanguageSelect, ThemeControl } from '../profile/DisplayPreferences';

/**
 * Langue, thème et mode « grand confort » avant la connexion : appliqués tout de suite (préférences locales),
 * puis transmis à l'inscription ou à l'acceptation d'une invitation (préférences initiales du compte).
 */
export function PublicDisplayOptions() {
  const { t } = useTranslation('auth');
  const prefs = usePreferences();
  return (
    <div className="flex flex-col gap-3" data-testid="public-display">
      <LanguageSelect id="public-locale" value={prefs.locale} onChange={(locale) => setPreferences({ locale })} />
      <details className="group rounded-2xl border border-divider bg-surface">
        <summary
          className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-3 px-4 py-2 font-medium [&::-webkit-details-marker]:hidden"
          data-testid="public-display-toggle"
        >
          <span>{t('publicDisplay.title')}</span>
          <span aria-hidden="true" className="text-muted transition-transform group-open:rotate-180">
            ▾
          </span>
        </summary>
        <div className="flex flex-col gap-5 border-t border-divider p-4">
          <ThemeControl value={prefs.theme} onChange={(theme) => setPreferences({ theme })} />
          <ComfortToggle value={prefs.comfort} onChange={(comfort) => setPreferences({ comfort })} />
        </div>
      </details>
    </div>
  );
}

/**
 * Mise en page commune des pages publiques (inscription, invitation, réinitialisation, consentement) :
 * colonne centrée (≤ 28rem) sur tous les écrans. `display` ajoute le choix de la langue et de l'affichage.
 */
export function PublicShell({
  title,
  subtitle,
  children,
  display = false,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  display?: boolean;
}) {
  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-md flex-col gap-5 px-5 pb-safe pt-safe">
      <header className="flex flex-col items-center gap-3 pt-8 text-center">
        <img src="/favicon.svg" alt="" width={64} height={64} className="rounded-2xl" />
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <div className="text-muted">{subtitle}</div>}
      </header>
      {display && <PublicDisplayOptions />}
      {children}
    </main>
  );
}
