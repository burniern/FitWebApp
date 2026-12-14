import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WellbeingField, WellbeingSettings } from '@shared/types';
import { useBloodPressure, useWellbeing } from '../../api/health';
import { Card, ErrorState, SegmentedControl, Spinner } from '../../components';
import { TimeChart } from '../../components/body/TimeChart';
import { MoreOptions } from '../../components/food';
import { BloodPressureCard } from '../../components/health/BloodPressureCard';
import { ReferenceNote } from '../../components/health/ReferenceNote';
import { WellbeingForm } from '../../components/health/WellbeingForm';
import { addDaysISO, formatDate, formatNumber, parseISODate, todayISO } from '../../lib/format';
import { averageOf, formatBp, formatSleep, formatSteps, PERIOD_DAYS, wellbeingSeries, type WellbeingPeriod } from '../../lib/health';

const CHART_FIELDS: readonly WellbeingField[] = ['sleep_min', 'steps', 'energy', 'mood', 'sleep_quality', 'resting_hr'];

/** Progrès › Bien-être : saisie rapide, moyennes, courbes ; tension si activée. Suivi personnel uniquement. */
export function WellbeingTab({ settings }: { settings: WellbeingSettings }) {
  const { t } = useTranslation('health');
  const [period, setPeriod] = useState<WellbeingPeriod>('1m');
  const today = todayISO();
  const from = addDaysISO(today, -(PERIOD_DAYS[period] - 1));
  const days = useWellbeing(from, today);
  const bp = useBloodPressure(from, today, settings.vitals_enabled);
  const fields = CHART_FIELDS.filter((f) => f !== 'resting_hr' || settings.vitals_enabled);
  const [field, setField] = useState<WellbeingField>('sleep_min');

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:items-start">
      <div className="flex flex-col gap-4">
        <WellbeingForm vitals={settings.vitals_enabled} />
        {settings.vitals_enabled && (bp.isPending ? null : <BloodPressureCard readings={bp.data ?? []} />)}
      </div>
      <div className="flex flex-col gap-4">
        <SegmentedControl
          ariaLabel={t('chart.periodLabel')}
          options={(['1m', '3m', '1y'] as const).map((value) => ({ value, label: t(`chart.periods.${value}`) }))}
          value={period}
          onChange={setPeriod}
          size="sm"
          testIdPrefix="wellbeing-period"
        />
        {days.isPending ? (
          <div className="flex justify-center py-12 text-accent">
            <Spinner size={32} />
          </div>
        ) : days.isError ? (
          <ErrorState error={days.error} onRetry={() => void days.refetch()} />
        ) : (
          <>
            <Card title={t('chart.averages')}>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="wellbeing-averages">
                <Avg label={t('fields.sleep_min')} value={formatSleep(averageOf(days.data, 'sleep_min'))} />
                <Avg label={t('fields.steps')} value={formatSteps(roundOrNull(averageOf(days.data, 'steps')))} />
                <Avg label={t('fields.energy')} value={scaleAvg(averageOf(days.data, 'energy'))} />
                <Avg label={t('fields.mood')} value={scaleAvg(averageOf(days.data, 'mood'))} />
                <Avg label={t('fields.sleep_quality')} value={scaleAvg(averageOf(days.data, 'sleep_quality'))} />
                {settings.vitals_enabled && bp.data && bp.data.length > 0 && (
                  <Avg
                    label={t('bp.title')}
                    value={formatBp(
                      roundOrNull(bp.data.reduce((s, r) => s + r.systolic, 0) / bp.data.length),
                      roundOrNull(bp.data.reduce((s, r) => s + r.diastolic, 0) / bp.data.length),
                    )}
                  />
                )}
              </dl>
              <p className="mt-2 text-xs text-muted">{t('chart.daysLogged', { count: days.data.length })}</p>
            </Card>
            <Card title={t('chart.title')}>
              <MoreOptions testId="wellbeing-field-more" className="mb-3">
                <SegmentedControl
                  ariaLabel={t('chart.fieldLabel')}
                  options={fields.map((value) => ({ value, label: t(`chartFields.${value}`) }))}
                  value={field}
                  onChange={setField}
                  size="sm"
                  testIdPrefix="wellbeing-field"
                  className="mb-3"
                />
              </MoreOptions>
              <FieldChart days={days.data} field={field} />
            </Card>
            {settings.vitals_enabled && bp.data && <BpChart readings={bp.data} />}
          </>
        )}
        <ReferenceNote vitals={settings.vitals_enabled} />
      </div>
    </div>
  );
}

const roundOrNull = (v: number | null) => (v === null || !Number.isFinite(v) ? null : Math.round(v));
const scaleAvg = (v: number | null) => (v === null ? '—' : `${formatNumber(v, 1)} / 5`);

function Avg({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface2 px-3 py-2">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function FieldChart({ days, field }: { days: Parameters<typeof wellbeingSeries>[0]; field: WellbeingField }) {
  const { t } = useTranslation('health');
  const data = useMemo(() => {
    const s = wellbeingSeries(days, field);
    return field === 'sleep_min' ? s.map((p) => ({ ...p, value: Math.round((p.value / 60) * 10) / 10 })) : s;
  }, [days, field]);
  if (data.length < 2) return <p className="py-8 text-center text-sm text-muted">{t('chart.notEnough')}</p>;
  const unit = t(`chartUnits.${field}`);
  return (
    <TimeChart
      data={data}
      unit={unit}
      decimals={field === 'sleep_min' ? 1 : 0}
      ariaLabel={t('chart.aria', {
        field: t(`chartFields.${field}`),
        from: formatDate(data[0]!.date),
        to: formatDate(data[data.length - 1]!.date),
        count: data.length,
      })}
      series={[{ key: 'value', name: t(`chartFields.${field}`), dots: true }]}
    />
  );
}

function BpChart({ readings }: { readings: Parameters<typeof BloodPressureCard>[0]['readings'] }) {
  const { t } = useTranslation('health');
  const data = useMemo(
    () =>
      [...readings]
        .sort((a, b) => a.measured_at.localeCompare(b.measured_at))
        .map((r) => ({ t: new Date(r.measured_at).getTime() || parseISODate(r.date).getTime(), date: r.date, sys: r.systolic, dia: r.diastolic })),
    [readings],
  );
  return (
    <Card title={t('bp.chartTitle')}>
      {data.length < 2 ? (
        <p className="py-8 text-center text-sm text-muted">{t('chart.notEnough')}</p>
      ) : (
        <TimeChart
          data={data}
          unit={t('units.mmHgUnit')}
          decimals={0}
          ariaLabel={t('bp.chartAria', { from: formatDate(data[0]!.date), to: formatDate(data[data.length - 1]!.date), count: data.length })}
          series={[
            { key: 'sys', name: t('fields.systolic'), dots: true },
            { key: 'dia', name: t('fields.diastolic'), color: 'text', dashed: true, dots: true },
          ]}
        />
      )}
    </Card>
  );
}
