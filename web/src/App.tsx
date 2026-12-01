import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { isApiError, setUnauthorizedHandler } from './api/client';
import { queryKeys } from './api/hooks';
import { OfflineBanner, ToastProvider, useToast } from './components';
import { consumeUpdateFlag, setupPwa } from './lib/pwa';
import { AppLayout } from './pages/AppLayout';
import { JournalPage } from './pages/JournalPage';
import { LoginPage } from './pages/LoginPage';
import { ProfilePage } from './pages/ProfilePage';
import { ProgressPage } from './pages/ProgressPage';
import { RequireAuth } from './pages/RequireAuth';
import { TodayPage } from './pages/TodayPage';
import { TrainingPage } from './pages/TrainingPage';
import { WelcomePage } from './pages/WelcomePage';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        // Pas de nouvel essai sur les erreurs « métier » (4xx) ni hors ligne.
        retry: (count, e) => {
          if (isApiError(e) && (e.code === 'NETWORK' || (e.status >= 400 && e.status < 500))) return false;
          return count < 2;
        },
      },
      mutations: { retry: false },
    },
  });
}

/** Branche le client API sur le routeur : 401 → /connexion sans rechargement. */
function AuthRedirector() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  useEffect(() => {
    setUnauthorizedHandler(() => {
      qc.setQueryData(queryKeys.me, null);
      navigate('/connexion', { replace: true });
    });
  }, [navigate, qc]);
  return null;
}

/** Enregistrement du service worker + toasts de mise à jour. */
function PwaUpdates() {
  const toast = useToast();
  useEffect(() => {
    if (consumeUpdateFlag()) {
      toast.show('Nouvelle version disponible : l’application a été mise à jour.', { variant: 'success' });
    }
    setupPwa((message) => toast.show(message));
  }, [toast]);
  return null;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/connexion" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/bienvenue" element={<WelcomePage />} />
        <Route element={<AppLayout />}>
          <Route index element={<TodayPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/entrainement" element={<TrainingPage />} />
          <Route path="/progres" element={<ProgressPage />} />
          <Route path="/profil" element={<ProfilePage />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App({ queryClient = createQueryClient() }: { queryClient?: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <AuthRedirector />
          <PwaUpdates />
          <OfflineBanner />
          <AppRoutes />
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
