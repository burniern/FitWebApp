import { lazy, Suspense } from 'react';
import { Route } from 'react-router-dom';
import { PageSpinner } from '../../../components';
import { TrainingPage } from '../../TrainingPage';
import { CardioEntryPage } from '../cardio/CardioEntryPage';
import { CardioPage } from '../cardio/CardioPage';
import { CoachSessionPage } from './CoachSessionPage';
import { ExerciseCreatePage } from './ExerciseCreatePage';
import { GearPage } from './GearPage';
import { ExercisesPage } from './ExercisesPage';
import { HistoryDetailPage } from './HistoryDetailPage';
import { HistoryPage } from './HistoryPage';
import { ProgramDetailPage } from './ProgramDetailPage';
import { ProgramEditPage } from './ProgramEditPage';
import { ProgramGeneratePage } from './ProgramGeneratePage';
import { ProgramsPage } from './ProgramsPage';
import { TemplateEditorPage } from './TemplateEditorPage';
import { TemplatesPage } from './TemplatesPage';

// Graphiques (recharts) chargés à la demande.
const ExerciseDetailPage = lazy(() => import('./ExerciseDetailPage').then((m) => ({ default: m.ExerciseDetailPage })));

/** Routes du hub Entraînement (à placer dans le `<Route element={<AppLayout />}>`). */
export function trainingHubRoutes() {
  return (
    <>
      <Route path="/entrainement" element={<TrainingPage />} />
      <Route path="/entrainement/coach" element={<CoachSessionPage />} />
      <Route path="/profil/materiel" element={<GearPage />} />
      <Route path="/entrainement/programmes" element={<ProgramsPage />} />
      <Route path="/entrainement/programmes/generer" element={<ProgramGeneratePage />} />
      <Route path="/entrainement/programmes/nouveau" element={<ProgramEditPage />} />
      <Route path="/entrainement/programmes/:id" element={<ProgramDetailPage />} />
      <Route path="/entrainement/programmes/:id/modifier" element={<ProgramEditPage />} />
      <Route path="/entrainement/modeles" element={<TemplatesPage />} />
      <Route path="/entrainement/modeles/nouveau" element={<TemplateEditorPage />} />
      <Route path="/entrainement/modeles/:id" element={<TemplateEditorPage />} />
      <Route path="/entrainement/exercices" element={<ExercisesPage />} />
      <Route path="/entrainement/exercices/nouveau" element={<ExerciseCreatePage />} />
      <Route
        path="/entrainement/exercices/:id"
        element={
          <Suspense fallback={<PageSpinner />}>
            <ExerciseDetailPage />
          </Suspense>
        }
      />
      <Route path="/entrainement/historique" element={<HistoryPage />} />
      <Route path="/entrainement/historique/:id" element={<HistoryDetailPage />} />
      <Route path="/entrainement/cardio" element={<CardioPage />} />
      <Route path="/entrainement/cardio/nouveau" element={<CardioEntryPage />} />
      <Route path="/entrainement/cardio/:id" element={<CardioEntryPage />} />
    </>
  );
}
