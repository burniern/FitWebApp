import { formatNumber } from '../lib/format';

interface MacroBarProps {
  label: string;
  value: number;
  target: number | null;
  /** Couleur de la barre (ex. '#4FC3F7' protéines). */
  color: string;
  unit?: string;
}

/** Barre horizontale « Protéines 85 / 140 g ». */
export function MacroBar({ label, value, target, color, unit = 'g' }: MacroBarProps) {
  const pct = target && target > 0 ? Math.min(100, (value / target) * 100) : 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium text-text">{label}</span>
        <span className="tabular-nums text-muted">
          <span className="font-semibold text-text">{formatNumber(value, 0)}</span>
          {target ? ` / ${formatNumber(target, 0)}` : ''}&nbsp;{unit}
        </span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-surface2"
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={target ?? undefined}
        aria-valuenow={Math.round(value)}
      >
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}
