import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { BottomNav } from '../components';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { resyncSubscription } from '../lib/push';
import { BatchWatcher } from '../components/batch/BatchWatcher';
import { VerifyBanner } from '../components/account/VerifyBanner';

export function AppLayout() {
  const { pathname } = useLocation();
  // Réenregistre l'abonnement push existant (base réinitialisée, changement de serveur…).
  useEffect(() => {
    void resyncSubscription();
  }, []);
  return (
    <>
      {/* Masque le contenu qui défile sous la barre d'état iOS (status bar translucide). */}
      <div aria-hidden="true" className="fixed inset-x-0 top-0 z-30 bg-bg" style={{ height: 'var(--safe-top)' }} />
      <main className="pb-nav mx-auto min-h-[100dvh] max-w-lg px-4">
        {/* Une erreur d'affichage n'emporte pas la navigation : on peut changer d'onglet. */}
        <ErrorBoundary resetKey={pathname}>
          <VerifyBanner />
          <Outlet />
        </ErrorBoundary>
      </main>
      <BottomNav />
      <BatchWatcher />
    </>
  );
}
