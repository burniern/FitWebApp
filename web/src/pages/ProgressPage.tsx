import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageHeader, SegmentedControl, useWideLayout } from '../components';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { NutritionTab } from './progress/NutritionTab';
import { RecordsTab } from './progress/RecordsTab';
import { WeightTab } from './progress/WeightTab';

type Tab = 'poids' | 'mensurations' | 'nutrition' | 'records';
const TABS: readonly Tab[] = ['poids', 'mensurations', 'nutrition', 'records'];

/** Progrès : poids, mensurations, nutrition (moyennes et graphique), records. Grilles sur tablette et PC. */
export function ProgressPage() {
  const { t } = useTranslation('progress');
  const [params, setParams] = useSearchParams();
  const requested = params.get('onglet');
  const tab: Tab = requested === 'mensurations' || requested === 'nutrition' || requested === 'records' ? requested : 'poids';
  useWideLayout();
  return (
    <>
      <PageHeader title={t('title')} />
      <SegmentedControl
        ariaLabel={t('tabsLabel')}
        options={TABS.map((value) => ({ value, label: t(`tabs.${value}`) }))}
        value={tab}
        onChange={(v) => setParams(v === 'poids' ? {} : { onglet: v }, { replace: true })}
        testIdPrefix="progress-tab"
        size="sm"
        className="mb-4 lg:max-w-2xl"
      />
      <div role="tabpanel" aria-label={t(`tabs.${tab}`)}>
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
