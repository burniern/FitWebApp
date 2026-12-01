import { IconToday } from '../components/icons';
import { formatDate, todayISO } from '../lib/format';
import { PlaceholderPage } from './PlaceholderPage';

export function TodayPage() {
  return (
    <PlaceholderPage
      title="Aujourd'hui"
      subtitle={formatDate(todayISO())}
      icon={<IconToday />}
      description="Calories restantes, macros, eau et séance du jour s'afficheront ici."
    />
  );
}
