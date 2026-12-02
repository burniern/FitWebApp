import { useRef } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { isApiError } from '../api/client';
import { useMe } from '../api/hooks';
import { ErrorState, PageSpinner } from '../components';
import { ConsentGate } from './account/ConsentGate';

export const SECURITY_SETUP_PATH = '/securite/configurer';
/** Pages accessibles avant la configuration du profil (onboarding). */
const BEFORE_ONBOARDING = new Set(['/bienvenue', SECURITY_SETUP_PATH, '/inscription/e-mail']);

/**
 * Garde d'authentification :
 * - 401 → /connexion ;
 * - session restreinte (`needs_2fa_setup`) → assistant 2FA, aucune autre page accessible ;
 * - consentements manquants (`needs_consent`) → écran bloquant d'acceptation ;
 * - profil non configuré → /bienvenue.
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  // Hors ligne sans session connue : chaque nouvel essai de /api/auth/me repasse la requête en « pending »
  // (React Query, aucune donnée). On garde alors l'application affichée au lieu de basculer sur le
  // chargement, ce qui démonterait la page — et une page qui lit `useMe` relancerait l'essai en boucle.
  const offline = useRef(false);
  if (me.isError) offline.current = isApiError(me.error) && me.error.code === 'NETWORK';
  else if (me.isSuccess) offline.current = false;

  if (me.isPending) return offline.current ? <Outlet /> : <PageSpinner />;

  if (me.isError) {
    // Hors ligne : on laisse accéder à l'application (données en cache / hors ligne).
    if (offline.current) return <Outlet />;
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

  // L'assistant 2FA passe avant le consentement : les codes de secours, affichés une seule fois à la fin de la
  // configuration, ne doivent pas être remplacés par l'écran de consentement (qui suit au clic sur « Continuer »).
  if (me.data.needs_consent && location.pathname !== SECURITY_SETUP_PATH) return <ConsentGate />;

  if (!me.data.onboarded && !BEFORE_ONBOARDING.has(location.pathname)) {
    return <Navigate to="/bienvenue" replace />;
  }

  return <Outlet />;
}
