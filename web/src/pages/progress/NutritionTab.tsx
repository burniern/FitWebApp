import { useThemeColors } from '../../theme/useThemeColors';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DayPlan, DiarySummaryDay } from '@shared/types';
import { useCycling, useDayPlans } from '../../api/cycling';
import { useDiarySummary } from '../../api/diary';
import { useProfile } from '../../api/hooks';
import { Card, EmptyState, ErrorState, SegmentedControl, Spinner } from '../../components';
import { MoreOptions } from '../../components/food';
import { IconJournal } from '../../components/icons';
import { addDaysISO, formatDateWithYear, formatKcal, formatNumber, formatQuantity, formatShortDate, todayISO } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';
import { displayUnit, toDisplay } from '../../lib/units';
import { fillDays, isOnTarget, kcalTicks, nutritionStats } from '../nutrition/summaryStats';

type Range = '7' | '30';
const RANGES: readonly Range[] = ['7', '30'];

export function NutritionTab() {
  const { t } = useTranslation('progress');
  const [range, setRange] = useState<Range>('7');
  const to = todayISO();
  const from = addDaysISO(to, -(Number(range) - 1));
  const summary = useDiarySummary(from, to);
  const profile = useProfile();
  const target = profile.data?.targets.kcal ?? null;
  // Objectifs différents les jours d'entraînement et de repos (phase 18) : objectif de chaque jour.
  const cycling = useCycling();
  const cyclingOn = cycling.data?.settings.enabled ?? false;
  const plans = useDayPlans(from, to, cyclingOn);
  const dayPlans = cyclingOn ? plans.data ?? null : null;

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        ariaLabel={t('nutrition.rangeLabel')}
        options={RANGES.map((value) => ({ value, label: t('nutrition.range', { count: Number(value) }) }))}
        value={range}
        onChange={setRange}
        testIdPrefix="nutrition-range"
        size="sm"
        kind="radio"
        className="lg:max-w-md"
      />
      {summary.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <NutritionContent summary={summary.data} from={from} to={to} target={target} days={Number(range)} dayPlans={dayPlans} />
      )}
    </div>
  );
}

function NutritionContent({
  summary,
  from,
  to,
  target,
  days,
  dayPlans,
}: {
  summary: DiarySummaryDay[];
  from: string;
  to: string;
  target: number | null;
  days: number;
  /** Type et objectif de chaque jour (null : objectif unique). */
  dayPlans: DayPlan[] | null;
}) {
  const { t } = useTranslation(['progress', 'common', 'today']);
  usePreferences(); // unités à jour
  const c = useThemeColors();
  const COLORS = { muted: c['text-muted'], border: c.divider, surface: c['surface-2'], text: c.text, accent: c['accent-text'], danger: c.danger };
  const planOf = useMemo(() => new Map((dayPlans ?? []).map((p) => [p.date, p])), [dayPlans]);
  const targetOf = useMemo(
    () => (dayPlans ? (date: string) => planOf.get(date)?.targets?.kcal ?? target : null),
    [dayPlans, planOf, target],
  );
  const stats = useMemo(() => nutritionStats(summary, targetOf ?? target), [summary, targetOf, target]);
  const raw = useMemo(() => fillDays(summary, from, to), [summary, from, to]);
  const unit = displayUnit('energy');
  const e = (kcal: number) => toDisplay('energy', kcal);
  const data = raw.map((d) => {
    const dayTarget = targetOf ? targetOf(d.date) : target;
    return { ...d, energy: e(d.kcal), target: dayTarget, targetD: dayTarget ? e(dayTarget) : null, type: planOf.get(d.date)?.type ?? null };
  });
  const trainingDays = dayPlans ? dayPlans.filter((p) => p.type === 'training').length : 0;

  if (!stats.avg) {
    return <EmptyState icon={<IconJournal />} title={t('nutrition.emptyTitle')} description={t('nutrition.emptyText', { count: days })} />;
  }

  const targetD = target ? e(target) : null;
  const maxY = Math.max(targetD ?? 0, ...data.map((d) => Math.max(d.energy, d.targetD ?? 0)));
  const yTicks = kcalTicks(maxY);
  const g = t('common:units.g');

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
      <Card title={t('nutrition.chartTitle')} className="lg:col-span-2">
        <div
          role="img"
          aria-label={t('nutrition.chartAria', { count: days, avg: formatKcal(stats.avg.kcal) })}
          style={{ height: 220 }}
          className="-ms-2"
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <CartesianGrid stroke={COLORS.border} strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="date"
                tickFormatter={(d: string) => formatShortDate(d)}
                stroke={COLORS.muted}
                tick={{ fill: COLORS.muted, fontSize: 12 }}
                tickLine={false}
                axisLine={{ stroke: COLORS.border }}
                minTickGap={16}
              />
              <YAxis
                domain={[0, yTicks[yTicks.length - 1]!]}
                ticks={yTicks}
                interval={0}
                allowDecimals={false}
                tickFormatter={(v: number) => formatNumber(v, 0)}
                stroke={COLORS.muted}
                tick={{ fill: COLORS.muted, fontSize: 12 }}
                tickLine={false}
                axisLine={false}
                width={52}
              />
              <Tooltip
                cursor={{ fill: COLORS.text, fillOpacity: 0.06 }}
                contentStyle={{ background: COLORS.surface, border: `1px solid ${COLORS.border}`, borderRadius: 12 }}
                labelStyle={{ color: COLORS.muted }}
                itemStyle={{ color: COLORS.text }}
                labelFormatter={(d: string) => {
                  const type = planOf.get(d)?.type;
                  return type ? `${formatDateWithYear(d)} · ${t(`today:dayType.${type}`)}` : formatDateWithYear(d);
                }}
                formatter={(v: number, name: string) => [
                  `${formatNumber(v, 0)} ${unit}`,
                  name === 'targetD' ? t('nutrition.dayTarget') : t('nutrition.energy'),
                ]}
              />
              {targetD && !dayPlans && (
                <ReferenceLine
                  y={targetD}
                  stroke={COLORS.text}
                  strokeDasharray="6 4"
                  label={{ value: t('nutrition.target'), position: 'insideTopRight', fill: COLORS.muted, fontSize: 12 }}
                />
              )}
              <Bar dataKey="energy" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map((d) => (
                  <Cell
                    key={d.date}
                    fill={d.target && d.kcal > d.target * 1.1 ? COLORS.danger : COLORS.accent}
                    fillOpacity={d.target && !isOnTarget(d.kcal, d.target) && d.kcal <= d.target * 1.1 ? 0.55 : 1}
                  />
                ))}
              </Bar>
              {dayPlans && (
                <Line
                  dataKey="targetD"
                  type="step"
                  stroke={COLORS.text}
                  strokeDasharray="6 4"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        {dayPlans ? (
          <p className="mt-2 text-xs text-muted" data-testid="nutrition-legend-cycling">
            {t('nutrition.legendCycling')} <span className="block" data-testid="nutrition-training-days">{t('nutrition.trainingDays', { count: trainingDays })}</span>
          </p>
        ) : (
          target && <p className="mt-2 text-xs text-muted">{t('nutrition.legend', { target: formatKcal(target) })}</p>
        )}
      </Card>

      <Card title={t('nutrition.averages')}>
        <p className="-mt-2 mb-3 text-sm text-muted">
          {t('nutrition.loggedDays', { count: stats.loggedDays, days })}
          <span className="sr-only" data-testid="nutrition-logged-days">
            {stats.loggedDays}
          </span>
        </p>
        <dl className="grid grid-cols-2 gap-2">
          <Stat label={t('nutrition.energy')} value={formatKcal(stats.avg.kcal)} testId="nutrition-avg-kcal" wide />
          <MoreOptions testId="nutrition-macros-more" className="col-span-2">
            <div className="col-span-2 grid grid-cols-2 gap-2">
              <Stat label={t('common:macros.protein')} value={`${formatNumber(stats.avg.protein_g, 0)} ${g}`} testId="nutrition-avg-protein" color="text-protein" />
              <Stat label={t('common:macros.carbs')} value={`${formatNumber(stats.avg.carbs_g, 0)} ${g}`} testId="nutrition-avg-carbs" color="text-carbs" />
              <Stat label={t('common:macros.fat')} value={`${formatNumber(stats.avg.fat_g, 0)} ${g}`} testId="nutrition-avg-fat" color="text-fat" />
            </div>
          </MoreOptions>
          <Stat label={t('common:macros.water')} value={formatQuantity('volume', stats.avg.water_ml)} testId="nutrition-avg-water" color="text-water" />
        </dl>
      </Card>

      {stats.onTargetDays !== null && (
        <Card title={t('nutrition.onTargetTitle')}>
          <p className="flex flex-wrap items-baseline gap-2">
            <span className="text-4xl font-bold tabular-nums text-accent" data-testid="nutrition-on-target">
              {stats.onTargetDays}
            </span>
            <span className="text-muted">{t('nutrition.onTargetOf', { count: stats.loggedDays })}</span>
          </p>
          <p className="mt-1 text-sm text-muted">
            {dayPlans ? t('nutrition.onTargetTextCycling') : t('nutrition.onTargetText', { target: formatKcal(target ?? 0) })}
          </p>
        </Card>
      )}
    </div>
  );
}

function Stat({ label, value, testId, color, wide }: { label: string; value: string; testId: string; color?: string; wide?: boolean }) {
  return (
    <div className={`rounded-xl bg-surface2 px-3 py-2 ${wide ? 'col-span-2' : ''}`}>
      <dt className={`text-xs ${color ?? 'text-muted'}`}>{label}</dt>
      <dd className="text-xl font-semibold tabular-nums" data-testid={testId}>
        {value}
      </dd>
    </div>
  );
}
