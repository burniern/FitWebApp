import { useLocation } from 'react-router-dom';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { IconCloudOff } from './icons';
import { useTranslation } from 'react-i18next';

/**
 * Bandeau global affiché quand l'appareil est hors ligne. Masqué sur l'écran plein écran de la séance en cours,
 * dont l'en-tête (durée, « Terminer ») affiche déjà l'état de synchronisation (« Hors ligne »).
 */
export function OfflineBanner() {
  const { t } = useTranslation();
  const online = useOnlineStatus();
  const { pathname } = useLocation();
  if (online || pathname === '/entrainement/seance') return null;
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="top-safe sticky inset-x-0 z-40 flex items-center justify-center gap-2 bg-carbs px-4 py-1.5 text-sm font-semibold text-bg"
    >
      {/* Dans le flux (sticky, et non fixed) : le bandeau ne masque pas le titre de la page. */}
      <IconCloudOff size={16} />
      {t('offline.banner')}
    </div>
  );
}
