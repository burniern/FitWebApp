import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconBack } from './icons';
import { useTranslation } from 'react-i18next';

interface PageHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Affiche un bouton retour (historique). */
  back?: boolean;
  action?: ReactNode;
}

export function PageHeader({ title, subtitle, back, action }: PageHeaderProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <header className="sticky top-safe z-20 -mx-4 mb-2 flex min-h-touch-lg items-center gap-1 bg-bg/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6">
      {back && (
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label={t('actions.back')}
          className="-ms-3 flex min-h-touch min-w-touch items-center justify-center rounded-full active:bg-surface2"
        >
          <IconBack />
        </button>
      )}
      <div className="min-w-0 flex-1">
        <h1 className="hyphens-auto break-words text-2xl font-bold tracking-tight">{title}</h1>
        {subtitle && <p className="break-words text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </header>
  );
}
