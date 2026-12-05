import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ISODate, MealTotals } from '@shared/types';
import { formatKcal } from '../../lib/format';
import { useMealLabel } from '../../lib/meals';
import { Card } from '../Card';
import { IconPlus } from '../icons';

/**
 * Tableau de bord : énergie par repas (repas activés dans les préférences, prises supplémentaires comprises, et
 * tout repas qui a déjà des aliments ce jour-là), avec un raccourci d'ajout par repas.
 */
export function MealsCard({ date, byMeal }: { date: ISODate; byMeal: MealTotals }) {
  const { t } = useTranslation('today');
  const mealName = useMealLabel();
  const withFood = Object.entries(byMeal)
    .filter(([, m]) => (m?.kcal ?? 0) > 0)
    .map(([k]) => k);
  const meals = mealName.journal(withFood);
  return (
    <Card title={t('meals.title')} data-testid="dash-meals">
      <ul className="-my-1 divide-y divide-divider">
        {meals.map((m) => {
          const kcal = (byMeal as Partial<Record<string, { kcal: number }>>)[m.key]?.kcal ?? 0;
          return (
            <li key={m.key} className="flex min-h-touch-lg flex-wrap items-center gap-x-3">
              <span className="min-w-[min(7rem,100%)] flex-1 break-words">{m.label}</span>
              <span className="shrink-0 tabular-nums text-muted" data-testid={`dash-meal-total-${m.key}`}>
                {formatKcal(kcal)}
              </span>
              <Link
                to={`/journal/ajouter?date=${date}&repas=${m.key}`}
                aria-label={t('meals.addAria', { meal: m.label })}
                data-testid={`dash-meal-add-${m.key}`}
                className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-accent hover:bg-surface2 active:bg-surface2"
              >
                <IconPlus size={22} />
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
