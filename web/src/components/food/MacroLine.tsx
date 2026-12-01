import { cn } from '../../lib/cn';
import { formatGrams } from '../../lib/format';

interface MacroLineProps {
  protein: number;
  carbs: number;
  fat: number;
  className?: string;
}

/** « P 12 g · G 30 g · L 5 g » avec les couleurs des macros. */
export function MacroLine({ protein, carbs, fat, className }: MacroLineProps) {
  return (
    <span className={cn('inline-flex flex-wrap gap-x-3 text-sm tabular-nums', className)}>
      <span>
        <span className="font-semibold text-protein">P</span> {formatGrams(protein)}
      </span>
      <span>
        <span className="font-semibold text-carbs">G</span> {formatGrams(carbs)}
      </span>
      <span>
        <span className="font-semibold text-fat">L</span> {formatGrams(fat)}
      </span>
    </span>
  );
}
