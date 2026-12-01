import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { isApiError } from '../api/client';
import { useMe } from '../api/hooks';
import { ErrorState, PageSpinner } from '../components';
import { isOnboardingSkipped } from '../lib/onboarding';

/** Garde d'authentification : 401 → /connexion ; profil non configuré → /bienvenue. */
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

  if (!me.data.onboarded && location.pathname !== '/bienvenue' && !isOnboardingSkipped()) {
    return <Navigate to="/bienvenue" replace />;
  }

  return <Outlet />;
}
