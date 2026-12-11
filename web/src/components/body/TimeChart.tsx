import type { TokenName } from '../../theme/tokens';
import { useThemeColors } from '../../theme/useThemeColors';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatDateWithYear, formatNumber, formatShortDate } from '../../lib/format';


export interface ChartSeries {
  key: string;
  name: string;
  /** Jeton du thème (`protein`, `carbs`, `text`…) ou couleur CSS ; défaut : accent. */
  color?: TokenName | string;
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

/** Courbe temporelle aux couleurs du thème (axes discrets, ligne accent, dates et infobulle selon la locale). */
export function TimeChart<T extends { t: number }>({
  data,
  series,
  unit,
  decimals = 1,
  height = 220,
  ariaLabel,
}: TimeChartProps<T>) {
  const c = useThemeColors();
  const COLORS = { muted: c['text-muted'], border: c.divider, surface: c['surface-2'], text: c.text, accent: c['accent-text'] };
  const resolve = (col?: string) => (col ? ((c as Record<string, string>)[col] ?? col) : COLORS.accent);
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
            // Infobulle bornée : une date longue (italien, grand confort) passe à la ligne au lieu de sortir de l'écran.
            wrapperStyle={{ maxWidth: 'min(14rem, calc(100vw - 2rem))' }}
            contentStyle={{
              background: COLORS.surface,
              border: `1px solid ${COLORS.border}`,
              borderRadius: 12,
              color: COLORS.text,
              whiteSpace: 'normal',
              overflowWrap: 'anywhere',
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
              stroke={resolve(s.color)}
              strokeWidth={s.dashed ? 2 : 2.5}
              strokeDasharray={s.dashed ? '6 4' : undefined}
              dot={s.dots ? { r: 3, fill: resolve(s.color), strokeWidth: 0 } : false}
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
