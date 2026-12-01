import type { NutritionTargets } from '@shared/types';
import { formatNumber } from '../lib/format';
import { macroSplit } from '../lib/profile';
import { cn } from '../lib/cn';

interface TargetsSummaryProps {
  targets: NutritionTargets;
  /** data-testid du gros chiffre kcal. */
  kcalTestId?: string;
  className?: string;
  /** Affiche la part des kcal de chaque macro. */
  showPct?: boolean;
}

const MACROS = [
  { key: 'protein_g', label: 'Protéines', color: 'text-protein', bar: 'bg-protein', pct: 'protein_pct' },
  { key: 'carbs_g', label: 'Glucides', color: 'text-carbs', bar: 'bg-carbs', pct: 'carbs_pct' },
  { key: 'fat_g', label: 'Lipides', color: 'text-fat', bar: 'bg-fat', pct: 'fat_pct' },
] as const;

/** Objectifs du jour : gros chiffre kcal, macros colorées, fibres et eau. */
export function TargetsSummary({ targets, kcalTestId = 'targets-kcal', className, showPct = true }: TargetsSummaryProps) {
  const split = macroSplit(targets);
  return (
    <div className={cn('flex flex-col gap-4', className)}>
      <div className="flex items-baseline gap-2">
        <span className="text-5xl font-bold leading-none tabular-nums text-accent" data-testid={kcalTestId}>
          {formatNumber(targets.kcal, 0)}
        </span>
        <span className="text-lg text-muted">kcal / jour</span>
      </div>
      <div className="flex h-2 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        {MACROS.map((m) => (
          <div key={m.key} className={m.bar} style={{ width: `${split[m.pct]}%` }} />
        ))}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {MACROS.map((m) => (
          <div key={m.key} className="rounded-xl bg-surface2 px-3 py-2">
            <dt className={cn('text-xs font-semibold uppercase tracking-wide', m.color)}>{m.label}</dt>
            <dd className="text-xl font-bold tabular-nums">
              {formatNumber(targets[m.key], 0)}&nbsp;<span className="text-sm font-normal text-muted">g</span>
            </dd>
            {showPct && <dd className="text-xs tabular-nums text-muted">{split[m.pct]}&nbsp;% des kcal</dd>}
          </div>
        ))}
      </dl>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="flex items-baseline justify-between rounded-xl bg-surface2 px-3 py-2">
          <dt className="text-muted">Fibres</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(targets.fiber_g, 0)}&nbsp;g</dd>
        </div>
        <div className="flex items-baseline justify-between rounded-xl bg-surface2 px-3 py-2">
          <dt className="text-water">Eau</dt>
          <dd className="font-semibold tabular-nums">{formatNumber(targets.water_ml, 0)}&nbsp;ml</dd>
        </div>
      </dl>
    </div>
  );
}
