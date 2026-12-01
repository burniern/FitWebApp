import { useLocation } from 'react-router-dom';
import { useOnlineStatus } from '../lib/useOnlineStatus';
import { IconCloudOff } from './icons';

/**
 * Bandeau global affiché quand l'appareil est hors ligne. Masqué sur l'écran plein écran de la séance en cours,
 * dont l'en-tête (durée, « Terminer ») affiche déjà l'état de synchronisation (« Hors ligne »).
 */
export function OfflineBanner() {
  const online = useOnlineStatus();
  const { pathname } = useLocation();
  if (online || pathname === '/entrainement/seance') return null;
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className="top-safe fixed inset-x-0 z-40 flex items-center justify-center gap-2 bg-carbs px-4 py-1.5 text-sm font-semibold text-bg"
    >
      <IconCloudOff size={16} />
      Hors ligne — les données affichées peuvent ne pas être à jour
    </div>
  );
}
