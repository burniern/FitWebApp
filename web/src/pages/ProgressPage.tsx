import { IconProgress } from '../components/icons';
import { PlaceholderPage } from './PlaceholderPage';

export function ProgressPage() {
  return (
    <PlaceholderPage
      title="Progrès"
      icon={<IconProgress />}
      description="Poids, mensurations, records personnels et historique nutritionnel."
    />
  );
}
