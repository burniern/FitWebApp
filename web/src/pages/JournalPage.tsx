import { IconJournal } from '../components/icons';
import { PlaceholderPage } from './PlaceholderPage';

export function JournalPage() {
  return (
    <PlaceholderPage
      title="Journal"
      icon={<IconJournal />}
      description="Vos repas du jour : recherche, scan de code-barres, photo et saisie manuelle."
    />
  );
}
