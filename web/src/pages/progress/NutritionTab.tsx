import { useThemeColors } from '../../theme/useThemeColors';
import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DiarySummaryDay } from '@shared/types';
import { useDiarySummary } from '../../api/diary';
import { useProfile } from '../../api/hooks';
import { Card, EmptyState, ErrorState, SegmentedControl, Spinner } from '../../components';
import { IconJournal } from '../../components/icons';
import { addDaysISO, formatDateWithYear, formatNumber, formatShortDate, todayISO } from '../../lib/format';
import { fillDays, isOnTarget, kcalTicks, nutritionStats } from '../nutrition/summaryStats';

type Range = '7' | '30';
const RANGES: ReadonlyArray<{ value: Range; label: string }> = [
  { value: '7', label: '7 jours' },
  { value: '30', label: '30 jours' },
];


export function NutritionTab() {
  const [range, setRange] = useState<Range>('7');
  const to = todayISO();
  const from = addDaysISO(to, -(Number(range) - 1));
  const summary = useDiarySummary(from, to);
  const profile = useProfile();
  const target = profile.data?.targets.kcal ?? null;

  return (
    <div className="flex flex-col gap-4">
      <SegmentedControl
        ariaLabel="Période"
        options={RANGES}
        value={range}
        onChange={setRange}
        testIdPrefix="nutrition-range"
        size="sm"
        kind="radio"
      />
      {summary.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <NutritionContent summary={summary.data} from={from} to={to} target={target} days={Number(range)} />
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
}: {
  summary: DiarySummaryDay[];
  from: string;
  to: string;
  target: number | null;
  days: number;
}) {
  const c = useThemeColors();
  const COLORS = { muted: c['text-muted'], border: c.divider, surface: c['surface-2'], text: c.text, accent: c['accent-text'], danger: c.danger };
  const stats = useMemo(() => nutritionStats(summary, target), [summary, target]);
  const data = useMemo(() => fillDays(summary, from, to), [summary, from, to]);

  if (!stats.avg) {
    return (
      <EmptyState
        icon={<IconJournal />}
        title="Pas encore de données"
        description={`Aucun repas ni eau saisi sur les ${days} derniers jours.`}
      />
    );
  }

  const maxY = Math.max(target ?? 0, ...data.map((d) => d.kcal));
  const yTicks = kcalTicks(maxY);

  return (
    <>
      <Card title="Calories par jour">
        <div role="img" aria-label={`Calories par jour sur ${days} jours`} style={{ height: 220 }} className="-ms-2">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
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
                width={44}
              />
              <Tooltip
                cursor={{ fill: COLORS.text, fillOpacity: 0.06 }}
                contentStyle={{ background: COLORS.surface, border: `1px solid ${COLORS.border}`, borderRadius: 12 }}
                labelStyle={{ color: COLORS.muted }}
                itemStyle={{ color: COLORS.text }}
                labelFormatter={(d: string) => formatDateWithYear(d)}
                formatter={(v: number) => [`${formatNumber(v, 0)} kcal`, 'Énergie']}
              />
              {target && (
                <ReferenceLine
                  y={target}
                  stroke={COLORS.text}
                  strokeDasharray="6 4"
                  label={{ value: 'Objectif', position: 'insideTopRight', fill: COLORS.muted, fontSize: 12 }}
                />
              )}
              <Bar dataKey="kcal" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                {data.map((d) => (
                  <Cell
                    key={d.date}
                    fill={target && d.kcal > target * 1.1 ? COLORS.danger : COLORS.accent}
                    fillOpacity={target && !isOnTarget(d.kcal, target) && d.kcal <= target * 1.1 ? 0.55 : 1}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
        {target && (
          <p className="mt-2 text-xs text-muted">
            Ligne pointillée : objectif de {formatNumber(target, 0)} kcal. En rouge : plus de 10 % au-dessus.
          </p>
        )}
      </Card>

      <Card title="Moyennes par jour">
        <p className="-mt-2 mb-3 text-sm text-muted">
          Sur <span data-testid="nutrition-logged-days">{stats.loggedDays}</span> jour{stats.loggedDays > 1 ? 's' : ''} saisi
          {stats.loggedDays > 1 ? 's' : ''} ({days} derniers jours)
        </p>
        <dl className="grid grid-cols-2 gap-2">
          <Stat label="Énergie" value={`${formatNumber(stats.avg.kcal, 0)} kcal`} testId="nutrition-avg-kcal" wide />
          <Stat label="Protéines" value={`${formatNumber(stats.avg.protein_g, 0)} g`} testId="nutrition-avg-protein" color="text-protein" />
          <Stat label="Glucides" value={`${formatNumber(stats.avg.carbs_g, 0)} g`} testId="nutrition-avg-carbs" color="text-carbs" />
          <Stat label="Lipides" value={`${formatNumber(stats.avg.fat_g, 0)} g`} testId="nutrition-avg-fat" color="text-fat" />
          <Stat label="Eau" value={`${formatNumber(stats.avg.water_ml, 0)} ml`} testId="nutrition-avg-water" color="text-water" />
        </dl>
      </Card>

      {stats.onTargetDays !== null && (
        <Card title="Objectif respecté">
          <p className="flex items-baseline gap-2">
            <span className="text-4xl font-bold tabular-nums text-accent" data-testid="nutrition-on-target">
              {stats.onTargetDays}
            </span>
            <span className="text-muted">
              / {stats.loggedDays} jour{stats.loggedDays > 1 ? 's' : ''} saisi{stats.loggedDays > 1 ? 's' : ''}
            </span>
          </p>
          <p className="mt-1 text-sm text-muted">Calories à ±10 % de l’objectif ({formatNumber(target!, 0)} kcal).</p>
        </Card>
      )}
    </>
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

