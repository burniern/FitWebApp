import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { PageHeader, SegmentedControl, useWideLayout } from '../components';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { NutritionTab } from './progress/NutritionTab';
import { RecordsTab } from './progress/RecordsTab';
import { ReviewTab } from './progress/ReviewTab';
import { WeightTab } from './progress/WeightTab';

type Tab = 'poids' | 'mensurations' | 'nutrition' | 'bilan' | 'records';
const TABS: readonly Tab[] = ['poids', 'mensurations', 'nutrition', 'bilan', 'records'];

/** Progrès : poids, mensurations, nutrition (moyennes et graphique), bilan hebdomadaire (phase 19), records. Grilles sur tablette et PC. */
export function ProgressPage() {
  const { t } = useTranslation('progress');
  const [params, setParams] = useSearchParams();
  const requested = params.get('onglet');
  const tab: Tab = TABS.includes(requested as Tab) ? (requested as Tab) : 'poids';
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
        ) : tab === 'bilan' ? (
          <ReviewTab />
        ) : (
          <RecordsTab />
        )}
      </div>
    </>
  );
}
