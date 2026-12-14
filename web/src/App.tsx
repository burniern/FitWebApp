import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { isApiError, setConsentRequiredHandler, setUnauthorizedHandler } from './api/client';
import { queryKeys } from './api/hooks';
import { PreferencesSync } from './api/preferences';
import i18n from './i18n';
import { ErrorBoundary, OfflineBanner, PageSpinner, ToastProvider, useToast } from './components';
import { consumeUpdateFlag, setupPwa } from './lib/pwa';
import { AppLayout } from './pages/AppLayout';
import { JournalPage } from './pages/JournalPage';
import { AddFoodPage } from './pages/journal/AddFoodPage';
import { NutritionDetailsPage } from './pages/journal/NutritionDetailsPage';
import { LoginPage } from './pages/LoginPage';
import { AccountPage } from './pages/account/AccountPage';
import { ReauthProvider } from './components/account/ReauthProvider';
import { MealFavoritesPage } from './pages/nutrition/MealFavoritesPage';
import { FastingPage } from './pages/nutrition/FastingPage';
import { PhotoMemoryPage } from './pages/nutrition/PhotoMemoryPage';
import { RecipeEditorPage } from './pages/nutrition/RecipeEditorPage';
import { RecipesPage } from './pages/nutrition/RecipesPage';
import { AboutPage } from './pages/AboutPage';
import { ProfileGoalsPage } from './pages/ProfileGoalsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { ProfilePage } from './pages/ProfilePage';
import { PreferencesPage } from './pages/PreferencesPage';

import { RequireAuth, SECURITY_SETUP_PATH } from './pages/RequireAuth';
import { TodayPage } from './pages/TodayPage';
import { trainingHubRoutes } from './pages/training/hub/routes';
import { WelcomePage } from './pages/WelcomePage';
import { KitchenPage } from './pages/batch/KitchenPage';
import { BatchHomePage } from './pages/batch/BatchHomePage';
import { BatchNewPage } from './pages/batch/BatchNewPage';
import { BatchPlanPage } from './pages/batch/BatchPlanPage';
import { LibraryPage, LibraryRecipePage } from './pages/batch/LibraryPage';
import { WorkoutRuntime } from './components/training';
import { SessionPage } from './pages/training/session/SessionPage';
import { SummaryPage } from './pages/training/session/SummaryPage';

// Graphiques (recharts) chargés à la demande.
const ProgressPage = lazy(() => import('./pages/ProgressPage').then((m) => ({ default: m.ProgressPage })));
// Écrans de comptes rarement ouverts (QR codes, administration) chargés à la demande.
const AdminPage = lazy(() => import('./pages/account/AdminPage').then((m) => ({ default: m.AdminPage })));
const SecurityPage = lazy(() => import('./pages/account/SecurityPage').then((m) => ({ default: m.SecurityPage })));
const SecuritySetupPage = lazy(() => import('./pages/account/SecuritySetupPage').then((m) => ({ default: m.SecuritySetupPage })));
const InvitationPage = lazy(() => import('./pages/account/InvitationPage').then((m) => ({ default: m.InvitationPage })));
const ResetPage = lazy(() => import('./pages/account/ResetPage').then((m) => ({ default: m.ResetPage })));
const SuperAdminPage = lazy(() => import('./pages/account/SuperAdminPage').then((m) => ({ default: m.SuperAdminPage })));
const SignupPage = lazy(() => import('./pages/account/SignupPage').then((m) => ({ default: m.SignupPage })));
const emailPages = () => import('./pages/account/EmailPages');
const CheckEmailPage = lazy(() => emailPages().then((m) => ({ default: m.CheckEmailPage })));
const VerifyEmailPage = lazy(() => emailPages().then((m) => ({ default: m.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() => emailPages().then((m) => ({ default: m.ForgotPasswordPage })));
const EmailResetPage = lazy(() => emailPages().then((m) => ({ default: m.EmailResetPage })));
const LegalPage = lazy(() => import('./pages/legal/LegalPage').then((m) => ({ default: m.LegalPage })));
const SupportPage = lazy(() => import('./pages/SupportPage').then((m) => ({ default: m.SupportPage })));
const social = () => import('./pages/social/routes');
const FriendsPage = lazy(() => social().then((m) => ({ default: m.FriendsPage })));
const PersonPage = lazy(() => social().then((m) => ({ default: m.PersonPage })));
const GroupsPage = lazy(() => social().then((m) => ({ default: m.GroupsPage })));
const GroupPage = lazy(() => social().then((m) => ({ default: m.GroupPage })));
const ChallengesPage = lazy(() => social().then((m) => ({ default: m.ChallengesPage })));
const ChallengeNewPage = lazy(() => social().then((m) => ({ default: m.ChallengeNewPage })));
const ChallengePage = lazy(() => social().then((m) => ({ default: m.ChallengePage })));
const SharesPage = lazy(() => social().then((m) => ({ default: m.SharesPage })));
const SharedViewPage = lazy(() => social().then((m) => ({ default: m.SharedViewPage })));
const ShoppingListPage = lazy(() => social().then((m) => ({ default: m.ShoppingListPage })));
const VoicePage = lazy(() => social().then((m) => ({ default: m.VoicePage })));
const MySupportPage = lazy(() => import('./pages/account/MySupportPage').then((m) => ({ default: m.MySupportPage })));
// Santé et données (phase 21) : rapport, import / export, Raccourcis.
const ReportPage = lazy(() => import('./pages/health/ReportPage').then((m) => ({ default: m.ReportPage })));
const ReportPrintPage = lazy(() => import('./pages/health/ReportPrintPage').then((m) => ({ default: m.ReportPrintPage })));
const DataPage = lazy(() => import('./pages/health/DataPage').then((m) => ({ default: m.DataPage })));
const ShortcutsPage = lazy(() => import('./pages/health/ShortcutsPage').then((m) => ({ default: m.ShortcutsPage })));

const lazyPage = (node: ReactNode) => <Suspense fallback={<PageSpinner />}>{node}</Suspense>;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // « always » : hors ligne, la requête part quand même (le service worker peut répondre depuis son cache,
        // sinon erreur « Pas de connexion réseau » + « Réessayer ») au lieu de rester en attente indéfiniment.
        networkMode: 'always',
        staleTime: 30_000,
        refetchOnWindowFocus: true,
        // Pas de nouvel essai sur les erreurs « métier » (4xx) ni hors ligne.
        retry: (count, e) => {
          if (isApiError(e) && (e.code === 'NETWORK' || (e.status >= 400 && e.status < 500))) return false;
          return count < 2;
        },
      },
      // Hors ligne, une saisie échoue tout de suite avec un message clair (pas de mise en file silencieuse,
      // qui pousserait à appuyer plusieurs fois puis enregistrerait tout au retour du réseau).
      mutations: { retry: false, networkMode: 'always' },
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
    // Nouvelle version des documents légaux : la session rafraîchie affiche l'écran de consentement.
    setConsentRequiredHandler(() => void qc.invalidateQueries({ queryKey: queryKeys.me }));
  }, [navigate, qc]);
  return null;
}

/** Enregistrement du service worker + toasts de mise à jour. */
function PwaUpdates() {
  const toast = useToast();
  useEffect(() => {
    if (consumeUpdateFlag()) {
      toast.show(i18n.t('common:pwa.updated'), { variant: 'success' });
    }
    setupPwa((message) => toast.show(message));
  }, [toast]);
  return null;
}

/** Filet de sécurité global (pages hors onglets : connexion, bienvenue, séance…), réinitialisé à chaque page. */
function RoutesWithBoundary() {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary resetKey={pathname}>
      <AppRoutes />
    </ErrorBoundary>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/connexion" element={<LoginPage />} />
      <Route path="/invitation" element={lazyPage(<InvitationPage />)} />
      <Route path="/reinitialisation" element={lazyPage(<ResetPage />)} />
      <Route path="/inscription" element={lazyPage(<SignupPage />)} />
      <Route path="/verifier-email" element={lazyPage(<VerifyEmailPage />)} />
      <Route path="/mot-de-passe-oublie" element={lazyPage(<ForgotPasswordPage />)} />
      <Route path="/reinitialiser" element={lazyPage(<EmailResetPage />)} />
      <Route path="/legal/:page" element={lazyPage(<LegalPage />)} />
      <Route element={<RequireAuth />}>
       {/* Assistant 2FA : hors de WorkoutRuntime (aucune synchro de données en session restreinte). */}
       <Route path={SECURITY_SETUP_PATH} element={lazyPage(<SecuritySetupPage />)} />
       <Route path="/inscription/e-mail" element={lazyPage(<CheckEmailPage />)} />
       <Route element={<WorkoutRuntime />}>
        <Route path="/bienvenue" element={<WelcomePage />} />
        <Route path="/journal/ajouter" element={<AddFoodPage />} />
        <Route path="/entrainement/seance" element={<SessionPage />} />
        <Route path="/entrainement/seance/:id/resume" element={<SummaryPage />} />
        {/* Rapport imprimable : hors de la coquille (ni navigation ni en-tête à l'impression). */}
        <Route path="/rapport" element={lazyPage(<ReportPrintPage />)} />
        <Route element={<AppLayout />}>
          <Route index element={<TodayPage />} />
          <Route path="/journal" element={<JournalPage />} />
          <Route path="/journal/:date/details" element={<NutritionDetailsPage />} />
          <Route path="/jeune" element={<FastingPage />} />
          <Route path="/profil/memoire-photo" element={<PhotoMemoryPage />} />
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
          <Route path="/profil/preferences" element={<PreferencesPage />} />

          <Route path="/profil/a-propos" element={<AboutPage />} />
          <Route path="/profil/recettes" element={<RecipesPage />} />
          <Route path="/profil/recettes/nouvelle" element={<RecipeEditorPage />} />
          <Route path="/profil/recettes/:id" element={<RecipeEditorPage />} />
          <Route path="/profil/favoris" element={<MealFavoritesPage />} />
          <Route path="/profil/cuisine" element={<KitchenPage />} />
          <Route path="/nutrition/batch" element={<BatchHomePage />} />
          <Route path="/nutrition/batch/nouveau" element={<BatchNewPage />} />
          <Route path="/nutrition/batch/bibliotheque" element={<LibraryPage />} />
          <Route path="/nutrition/batch/bibliotheque/:id" element={<LibraryRecipePage />} />
          <Route path="/nutrition/batch/:id" element={<BatchPlanPage />} />
          <Route path="/profil/compte" element={<AccountPage />} />
          <Route path="/profil/securite" element={lazyPage(<SecurityPage />)} />
          <Route path="/admin" element={lazyPage(<AdminPage />)} />
          <Route path="/superadmin" element={lazyPage(<SuperAdminPage />)} />
          <Route path="/soutenir" element={lazyPage(<SupportPage />)} />
          <Route path="/profil/soutien" element={lazyPage(<MySupportPage />)} />
          {/* Phase 22 — amis, groupes, défis, partages, liste de courses, saisie vocale. */}
          <Route path="/profil/amis" element={lazyPage(<FriendsPage />)} />
          <Route path="/profil/amis/:publicId" element={lazyPage(<PersonPage />)} />
          <Route path="/profil/groupes" element={lazyPage(<GroupsPage />)} />
          <Route path="/profil/groupes/:id" element={lazyPage(<GroupPage />)} />
          <Route path="/profil/defis" element={lazyPage(<ChallengesPage />)} />
          <Route path="/profil/defis/nouveau" element={lazyPage(<ChallengeNewPage />)} />
          <Route path="/profil/defis/:id" element={lazyPage(<ChallengePage />)} />
          <Route path="/profil/partages" element={lazyPage(<SharesPage />)} />
          <Route path="/partage/:id" element={lazyPage(<SharedViewPage />)} />
          <Route path="/profil/courses" element={lazyPage(<ShoppingListPage />)} />
          <Route path="/saisie-vocale" element={lazyPage(<VoicePage />)} />
          <Route path="/profil/rapport" element={lazyPage(<ReportPage />)} />
          <Route path="/profil/donnees" element={lazyPage(<DataPage />)} />
          <Route path="/profil/raccourcis" element={lazyPage(<ShortcutsPage />)} />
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
      <PreferencesSync />
      <ToastProvider>
        <BrowserRouter>
          <ReauthProvider>
            <AuthRedirector />
            <PwaUpdates />
            <OfflineBanner />
            <RoutesWithBoundary />
          </ReauthProvider>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
