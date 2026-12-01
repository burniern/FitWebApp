import { useOnlineStatus } from '../lib/useOnlineStatus';
import { IconCloudOff } from './icons';

/** Bandeau global affiché quand l'appareil est hors ligne. */
export function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) return null;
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
