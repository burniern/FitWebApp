import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { formatNumber } from '../lib/format';

export type MacroTone = 'protein' | 'carbs' | 'fat' | 'fiber' | 'water' | 'accent';

const TONES: Record<MacroTone, string> = {
  protein: 'bg-protein',
  carbs: 'bg-carbs',
  fat: 'bg-fat',
  fiber: 'bg-muted',
  water: 'bg-water',
  accent: 'bg-accent',
};

interface MacroBarProps {
  label: string;
  value: number;
  target: number | null;
  /** Couleur sémantique de la barre (jetons du thème). */
  tone?: MacroTone;
  /** @deprecated couleur CSS libre ; préférer `tone` (suit le thème clair/sombre). */
  color?: string;
  unit?: string;
}

/** Barre horizontale « Protéines 85 / 140 g ». */
export function MacroBar({ label, value, target, tone = 'accent', color, unit }: MacroBarProps) {
  const { t } = useTranslation();
  const pct = target && target > 0 ? Math.min(100, (value / target) * 100) : 0;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm">
        <span className="font-medium text-text">{label}</span>
        <span className="tabular-nums text-muted">
          <span className="font-semibold text-text">{formatNumber(value, 0)}</span>
          {target ? ` / ${formatNumber(target, 0)}` : ''}&nbsp;{unit ?? t('units.g')}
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
        <div
          className={cn('h-full rounded-full transition-[width] duration-300', !color && TONES[tone])}
          style={{ width: `${pct}%`, backgroundColor: color }}
        />
      </div>
    </div>
  );
}
