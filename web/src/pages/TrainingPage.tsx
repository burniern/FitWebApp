import { IconTraining } from '../components/icons';
import { PlaceholderPage } from './PlaceholderPage';

export function TrainingPage() {
  return (
    <PlaceholderPage
      title="Entraînement"
      icon={<IconTraining />}
      description="Séances, programmes, modèles et bibliothèque d'exercices."
    />
  );
}
