import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { isApiError } from '../api/client';
import { useMe } from '../api/hooks';
import { ErrorState, PageSpinner } from '../components';

export const SECURITY_SETUP_PATH = '/securite/configurer';

/**
 * Garde d'authentification :
 * - 401 → /connexion ;
 * - session restreinte (`needs_2fa_setup`) → assistant 2FA, aucune autre page accessible ;
 * - profil non configuré → /bienvenue.
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();

  if (me.isPending) return <PageSpinner />;

  if (me.isError) {
    // Hors ligne : on laisse accéder à l'application (données en cache / hors ligne).
    if (isApiError(me.error) && me.error.code === 'NETWORK') return <Outlet />;
    return (
      <main className="px-4">
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </main>
    );
  }

  if (!me.data) {
    return <Navigate to="/connexion" replace state={{ from: location.pathname + location.search }} />;
  }

  if (me.data.needs_2fa_setup) {
    return location.pathname === SECURITY_SETUP_PATH ? <Outlet /> : <Navigate to={SECURITY_SETUP_PATH} replace />;
  }

  if (!me.data.onboarded && location.pathname !== '/bienvenue' && location.pathname !== SECURITY_SETUP_PATH) {
    return <Navigate to="/bienvenue" replace />;
  }

  return <Outlet />;
}
