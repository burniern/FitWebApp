import { useSearchParams } from 'react-router-dom';
import { PageHeader, SegmentedControl } from '../components';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { NutritionTab } from './progress/NutritionTab';
import { RecordsTab } from './progress/RecordsTab';
import { WeightTab } from './progress/WeightTab';

type Tab = 'poids' | 'mensurations' | 'nutrition' | 'records';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'poids', label: 'Poids' },
  { value: 'mensurations', label: 'Mensurations' },
  { value: 'nutrition', label: 'Nutrition' },
  { value: 'records', label: 'Records' },
];

export function ProgressPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('onglet');
  const tab: Tab = requested === 'mensurations' || requested === 'nutrition' || requested === 'records' ? requested : 'poids';
  return (
    <>
      <PageHeader title="Progrès" />
      <SegmentedControl
        ariaLabel="Sections des progrès"
        options={TABS}
        value={tab}
        onChange={(t) => setParams(t === 'poids' ? {} : { onglet: t }, { replace: true })}
        testIdPrefix="progress-tab"
        size="sm"
        className="mb-4"
      />
      <div role="tabpanel">
        {tab === 'poids' ? (
          <WeightTab />
        ) : tab === 'mensurations' ? (
          <MeasurementsTab />
        ) : tab === 'nutrition' ? (
          <NutritionTab />
        ) : (
          <RecordsTab />
        )}
      </div>
    </>
  );
}
