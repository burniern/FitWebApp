import { useSearchParams } from 'react-router-dom';
import { PageHeader, SegmentedControl } from '../components';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { NutritionTab } from './progress/NutritionTab';
import { WeightTab } from './progress/WeightTab';

type Tab = 'poids' | 'mensurations' | 'nutrition';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'poids', label: 'Poids' },
  { value: 'mensurations', label: 'Mensurations' },
  { value: 'nutrition', label: 'Nutrition' },
];

export function ProgressPage() {
  const [params, setParams] = useSearchParams();
  const requested = params.get('onglet');
  const tab: Tab = requested === 'mensurations' || requested === 'nutrition' ? requested : 'poids';
  return (
    <>
      <PageHeader title="Progrès" />
      <SegmentedControl
        ariaLabel="Sections des progrès"
        options={TABS}
        value={tab}
        onChange={(t) => setParams(t === 'poids' ? {} : { onglet: t }, { replace: true })}
        testIdPrefix="progress-tab"
        className="mb-4"
      />
      <div role="tabpanel">{tab === 'poids' ? <WeightTab /> : tab === 'mensurations' ? <MeasurementsTab /> : <NutritionTab />}</div>
    </>
  );
}
