import { useSearchParams } from 'react-router-dom';
import { PageHeader, SegmentedControl } from '../components';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { WeightTab } from './progress/WeightTab';

type Tab = 'poids' | 'mensurations';
const TABS: ReadonlyArray<{ value: Tab; label: string }> = [
  { value: 'poids', label: 'Poids' },
  { value: 'mensurations', label: 'Mensurations' },
];

export function ProgressPage() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('onglet') === 'mensurations' ? 'mensurations' : 'poids';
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
      <div role="tabpanel">{tab === 'poids' ? <WeightTab /> : <MeasurementsTab />}</div>
    </>
  );
}
