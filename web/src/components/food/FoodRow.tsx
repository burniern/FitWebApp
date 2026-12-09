import { useTranslation } from 'react-i18next';
import type { Food, FoodSource } from '@shared/types';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { sourceLabel } from '../../lib/nutrition';
import { IconStar } from './icons';

const SOURCE_CLASSES: Record<FoodSource, string> = {
  swiss: 'border-danger/40 text-danger',
  off: 'border-carbs/40 text-carbs',
  custom: 'border-accent/40 text-accent',
  recipe: 'border-protein/40 text-protein',
  ai: 'border-fat/40 text-fat',
  ciqual: 'border-water/40 text-water',
};

export function SourceBadge({ source }: { source: FoodSource }) {
  useTranslation('journal');
  return (
    <span
      className={cn('inline-flex shrink-0 items-center rounded-md border px-1.5 text-xs font-semibold', SOURCE_CLASSES[source])}
    >
      {sourceLabel(source)}
    </span>
  );
}

interface FoodRowProps {
  food: Food;
  onSelect: (food: Food) => void;
  testId?: string;
}

/** Ligne de résultat : nom, marque, kcal/100 g, badge source. */
export function FoodRow({ food, onSelect, testId = 'food-result' }: FoodRowProps) {
  const { t } = useTranslation('journal');
  return (
    <li>
      <button
        type="button"
        data-testid={testId}
        onClick={() => onSelect(food)}
        className="flex min-h-touch-lg w-full items-center gap-3 rounded-xl px-3 py-2 text-start hover:bg-surface2 active:bg-surface2"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-start gap-1.5">
            <span className="min-w-0 break-words font-medium">{food.name}</span>
            {food.favorite && <IconStar size={14} filled className="mt-1 shrink-0 text-accent" aria-label={t('food.favorite')} />}
          </span>
          <span className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
            <SourceBadge source={food.source} />
            {food.brand && <span className="min-w-0 break-words">{food.brand}</span>}
          </span>
        </span>
        <span className="shrink-0 text-end text-sm tabular-nums text-muted">
          <span className="font-semibold text-text">{formatKcal(food.kcal)}</span>
          <br />
          {t('food.per100Short')}
        </span>
      </button>
    </li>
  );
}
