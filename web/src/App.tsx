import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { isApiError, setUnauthorizedHandler } from './api/client';
import { queryKeys } from './api/hooks';
import { OfflineBanner, PageSpinner, ToastProvider, useToast } from './components';
import { consumeUpdateFlag, setupPwa } from './lib/pwa';
import { AppLayout } from './pages/AppLayout';
import { JournalPage } from './pages/JournalPage';
import { AddFoodPage } from './pages/journal/AddFoodPage';
import { NutritionDetailsPage } from './pages/journal/NutritionDetailsPage';
import { LoginPage } from './pages/LoginPage';
import { MealFavoritesPage } from './pages/nutrition/MealFavoritesPage';
import { RecipeEditorPage } from './pages/nutrition/RecipeEditorPage';
import { RecipesPage } from './pages/nutrition/RecipesPage';
import { AboutPage } from './pages/AboutPage';
import { ProfileGoalsPage } from './pages/ProfileGoalsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { RequireAuth } from './pages/RequireAuth';
import { TodayPage } from './pages/TodayPage';
import { trainingHubRoutes } from './pages/training/hub/routes';
import { WelcomePage } from './pages/WelcomePage';
import { WorkoutRuntime } from './components/training';
import { SessionPage } from './pages/training/session/SessionPage';
import { SummaryPage } from './pages/training/session/SummaryPage';

// Graphiques (recharts) chargés à la demande.
const ProgressPage = lazy(() => import('./pages/ProgressPage').then((m) => ({ default: m.ProgressPage })));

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
       <Route element={<WorkoutRuntime />}>
        <Route path="/bienvenue" element={<WelcomePage />} />
        <Route path="/journal/ajouter" element={<AddFoodPage />} />
        <Route path="/entrainement/seance" element={<SessionPage />} />
        <Route path="/entrainement/seance/:id/resume" element={<SummaryPage />} />
        <Route element={<AppLayout />}>
          <Route index element={<TodayPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/journal/:date/details" element={<NutritionDetailsPage />} />
          {trainingHubRoutes()}
          <Route
            path="/progres"
            element={
              <Suspense fallback={<PageSpinner />}>
                <ProgressPage />
              </Suspense>
            }
          />
          <Route path="/profil" element={<ProfilePage />} />
          <Route path="/profil/objectifs" element={<ProfileGoalsPage />} />
          <Route path="/profil/notifications" element={<NotificationsPage />} />
          <Route path="/profil/a-propos" element={<AboutPage />} />
          <Route path="/profil/recettes" element={<RecipesPage />} />
          <Route path="/profil/recettes/nouvelle" element={<RecipeEditorPage />} />
          <Route path="/profil/recettes/:id" element={<RecipeEditorPage />} />
          <Route path="/profil/favoris" element={<MealFavoritesPage />} />
        </Route>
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
