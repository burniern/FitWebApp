import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { AppShell } from '../components/shell/AppShell';
import { resyncSubscription } from '../lib/push';
import { BatchWatcher } from '../components/batch/BatchWatcher';
import { VerifyBanner } from '../components/account/VerifyBanner';
import { GuidedTour } from '../components/social/GuidedTour';

export function AppLayout() {
  const { pathname } = useLocation();
  // Réenregistre l'abonnement push existant (base réinitialisée, changement de serveur…).
  useEffect(() => {
    void resyncSubscription();
  }, []);
  return (
    <>
      <AppShell>
        {/* Une erreur d'affichage n'emporte pas la navigation : on peut changer d'onglet. */}
        <ErrorBoundary resetKey={pathname}>
          <VerifyBanner />
          <Outlet />
        </ErrorBoundary>
      </AppShell>
      <BatchWatcher />
      <GuidedTour />
    </>
  );
}
