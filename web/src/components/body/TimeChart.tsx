import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateWithYear, formatNumber, formatShortDate } from '../../lib/format';

const COLORS = { muted: '#8B94A3', border: '#2A303B', surface: '#1E232C', text: '#F3F5F7', accent: '#C6FF3D' };

export interface ChartSeries {
  key: string;
  name: string;
  color?: string;
  dashed?: boolean;
  dots?: boolean;
}

interface TimeChartProps<T extends { t: number }> {
  data: ReadonlyArray<T>;
  series: ReadonlyArray<ChartSeries>;
  unit: string;
  decimals?: number;
  height?: number;
  ariaLabel: string;
}

/** Courbe temporelle lisible sur fond sombre (axes gris, ligne accent, dates fr-CH, infobulle en français). */
export function TimeChart<T extends { t: number }>({
  data,
  series,
  unit,
  decimals = 1,
  height = 220,
  ariaLabel,
}: TimeChartProps<T>) {
  const fmt = (v: number) => `${formatNumber(v, decimals)} ${unit}`;
  return (
    <div role="img" aria-label={ariaLabel} style={{ height }} className="-ms-2">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data as T[]} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke={COLORS.border} strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="t"
            type="number"
            scale="time"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(t: number) => formatShortDate(new Date(t))}
            stroke={COLORS.muted}
            tick={{ fill: COLORS.muted, fontSize: 12 }}
            tickLine={false}
            axisLine={{ stroke: COLORS.border }}
            minTickGap={24}
          />
          <YAxis
            domain={[(min: number) => Math.floor(min - 1), (max: number) => Math.ceil(max + 1)]}
            allowDecimals={false}
            tickFormatter={(v: number) => formatNumber(v, 0)}
            stroke={COLORS.muted}
            tick={{ fill: COLORS.muted, fontSize: 12 }}
            tickLine={false}
            axisLine={false}
            width={40}
          />
          <Tooltip
            contentStyle={{
              background: COLORS.surface,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 12,
              color: COLORS.text,
            }}
            labelStyle={{ color: COLORS.muted, marginBottom: 4 }}
            labelFormatter={(t) => formatDateWithYear(new Date(Number(t)))}
            formatter={(v, name) => [fmt(Number(v)), name]}
          />
          {series.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color ?? COLORS.accent}
              strokeWidth={s.dashed ? 2 : 2.5}
              strokeDasharray={s.dashed ? '6 4' : undefined}
              dot={s.dots ? { r: 3, fill: s.color ?? COLORS.accent, strokeWidth: 0 } : false}
              activeDot={{ r: 5 }}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
