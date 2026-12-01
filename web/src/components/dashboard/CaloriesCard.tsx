import type { DayTotals, NutritionTargets } from '@shared/types';
import { formatNumber } from '../../lib/format';
import { kcalRemaining } from './logic';
import { Card } from '../Card';
import { MacroBar } from '../MacroBar';
import { ProgressRing } from '../ProgressRing';

interface CaloriesCardProps {
  totals: DayTotals;
  targets: NutritionTargets;
}

/** Anneau « kcal restantes » + barres macros et fibres. */
export function CaloriesCard({ totals, targets }: CaloriesCardProps) {
  const remaining = kcalRemaining(totals.kcal, targets.kcal);
  const over = remaining < 0;
  return (
    <Card>
      <div className="flex flex-col items-center">
        <ProgressRing
          value={totals.kcal}
          max={targets.kcal}
          size={216}
          strokeWidth={16}
          ariaLabel={
            over
              ? `Objectif dépassé de ${formatNumber(-remaining, 0)} kcal`
              : `${formatNumber(remaining, 0)} kcal restantes sur ${formatNumber(targets.kcal, 0)}`
          }
        >
          <span
            className={`text-5xl font-bold leading-none tabular-nums ${over ? 'text-danger' : 'text-text'}`}
            data-testid="dash-kcal-remaining"
          >
            {over ? `+${formatNumber(-remaining, 0)}` : formatNumber(remaining, 0)}
          </span>
          <span className={`mt-1 text-sm ${over ? 'font-semibold text-danger' : 'text-muted'}`}>
            {over ? 'kcal de trop' : 'kcal restantes'}
          </span>
          <span className="mt-0.5 text-xs tabular-nums text-muted">sur {formatNumber(targets.kcal, 0)}</span>
        </ProgressRing>
        <dl className="mt-4 grid w-full grid-cols-2 gap-2 text-center">
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">Consommé</dt>
            <dd className="text-lg font-semibold tabular-nums">
              <span data-testid="dash-kcal-consumed">{formatNumber(totals.kcal, 0)}</span>&nbsp;kcal
            </dd>
          </div>
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">Objectif</dt>
            <dd className="text-lg font-semibold tabular-nums">
              <span data-testid="targets-kcal">{formatNumber(targets.kcal, 0)}</span>&nbsp;kcal
            </dd>
          </div>
        </dl>
      </div>
      <div className="mt-5 flex flex-col gap-3">
        <div data-testid="dash-macro-protein">
          <MacroBar label="Protéines" value={totals.protein_g} target={targets.protein_g} color="#4FC3F7" />
        </div>
        <div data-testid="dash-macro-carbs">
          <MacroBar label="Glucides" value={totals.carbs_g} target={targets.carbs_g} color="#FFB74D" />
        </div>
        <div data-testid="dash-macro-fat">
          <MacroBar label="Lipides" value={totals.fat_g} target={targets.fat_g} color="#F06292" />
        </div>
        <div data-testid="dash-macro-fiber">
          <MacroBar label="Fibres" value={totals.fiber_g ?? 0} target={targets.fiber_g} color="#8B94A3" />
        </div>
      </div>
    </Card>
  );
}
