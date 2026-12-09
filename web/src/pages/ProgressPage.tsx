import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useWellbeingSettings } from '../api/health';
import { PageHeader, SegmentedControl, useWideLayout } from '../components';
import { CardioTab } from './progress/CardioTab';
import { MeasurementsTab } from './progress/MeasurementsTab';
import { NutritionTab } from './progress/NutritionTab';
import { RecordsTab } from './progress/RecordsTab';
import { ReviewTab } from './progress/ReviewTab';
import { WeightTab } from './progress/WeightTab';
import { WellbeingTab } from './progress/WellbeingTab';

type Tab = 'poids' | 'mensurations' | 'nutrition' | 'bilan' | 'records' | 'cardio' | 'bien-etre';
const BASE_TABS: readonly Tab[] = ['poids', 'mensurations', 'nutrition', 'bilan', 'records', 'cardio'];

/**
 * Progrès : poids, mensurations, nutrition (moyennes et graphique), bilan hebdomadaire (phase 19), records, cardio et
 * bien-être (phase 21, masquable dans les préférences). Grilles sur tablette et PC.
 */
export function ProgressPage() {
  const { t } = useTranslation('progress');
  const [params, setParams] = useSearchParams();
  const settings = useWellbeingSettings();
  const TABS: readonly Tab[] = settings.data?.enabled ? [...BASE_TABS, 'bien-etre'] : BASE_TABS;
  const requested = params.get('onglet');
  const tab: Tab = (TABS as readonly string[]).includes(requested ?? '') ? (requested as Tab) : 'poids';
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
        scrollable
        className="mb-4 lg:max-w-3xl"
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
        ) : tab === 'records' ? (
          <RecordsTab />
        ) : tab === 'cardio' ? (
          <CardioTab />
        ) : (
          settings.data && <WellbeingTab settings={settings.data} />
        )}
      </div>
    </>
  );
}
