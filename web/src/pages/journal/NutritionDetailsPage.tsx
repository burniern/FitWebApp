import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MICRONUTRIENTS } from '@shared/types';
import { useDiaryDay } from '../../api/diary';
import { Card, EmptyState, ErrorState, PageHeader, PageSpinner, useWideLayout } from '../../components';
import { formatKcal, formatNumber, formatRelativeDay, todayISO } from '../../lib/format';

/** Décimales selon l'ordre de grandeur : les petites valeurs (vitamines en mg/µg) ne s'affichent pas « 0 ». */
export function detailDecimals(value: number, unit: string): number {
  if (unit === 'kcal') return 0;
  const v = Math.abs(value);
  if (v === 0) return 0;
  if (v < 1) return 2;
  if (v < 10 || unit === 'g') return 1;
  return 0;
}

function Row({ label, value, unit, energy }: { label: string; value: number | null | undefined; unit?: string; energy?: boolean }) {
  const known = typeof value === 'number' && Number.isFinite(value);
  return (
    <li className="flex min-h-touch items-center justify-between gap-3 border-t border-divider first:border-t-0">
      <span className="min-w-0 break-words">{label}</span>
      <span className={known ? 'shrink-0 font-semibold tabular-nums' : 'shrink-0 text-muted'}>
        {!known ? '–' : energy ? formatKcal(value) : `${formatNumber(value, detailDecimals(value, unit ?? 'g'))} ${unit ?? ''}`}
      </span>
    </li>
  );
}

/** Détails nutritionnels du jour : nutriments secondaires et micronutriments connus. */
export function NutritionDetailsPage() {
  const { t } = useTranslation(['journal', 'common']);
  const { date: param } = useParams();
  const date = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : todayISO();
  const day = useDiaryDay(date);
  useWideLayout();
  const g = t('common:units.g');

  return (
    <div className="flex flex-col gap-4 pb-4">
      <PageHeader back title={t('details.title')} subtitle={<span className="first-letter:uppercase">{formatRelativeDay(date)}</span>} />
      {day.isPending ? (
        <PageSpinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : day.data.entries.length === 0 ? (
        <EmptyState title={t('details.emptyTitle')} description={t('details.emptyText')} />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
            <Card title={t('details.nutrients')}>
              <ul data-testid="details-macros">
                <Row label={t('nutrients.energy')} value={day.data.totals.kcal} energy />
                <Row label={t('common:macros.protein')} value={day.data.totals.protein_g} unit={g} />
                <Row label={t('common:macros.carbs')} value={day.data.totals.carbs_g} unit={g} />
                <Row label={t('nutrients.sugars')} value={day.data.totals.sugars_g} unit={g} />
                <Row label={t('common:macros.fat')} value={day.data.totals.fat_g} unit={g} />
                <Row label={t('nutrients.satFat')} value={day.data.totals.sat_fat_g} unit={g} />
                <Row label={t('common:macros.fiber')} value={day.data.totals.fiber_g} unit={g} />
                <Row label={t('nutrients.salt')} value={day.data.totals.salt_g} unit={g} />
              </ul>
            </Card>
            <Card title={t('details.micros')}>
              <ul data-testid="details-micros">
                {MICRONUTRIENTS.map((m) => (
                  <Row key={m.key} label={t(`micros.${m.key}`)} value={day.data.totals.micros[m.key]} unit={m.unit} />
                ))}
              </ul>
            </Card>
          </div>
          <p className="px-1 text-sm text-muted">{t('details.note')}</p>
        </>
      )}
    </div>
  );
}
