import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import type { DiaryEntry, EntryOrigin, Food, MealKey } from '@shared/types';
import { useAddEntry } from '../../api/diary';
import { useToggleFoodFavorite } from '../../api/foods';
import { errorMessage } from '../../api/client';
import { cn } from '../../lib/cn';
import { formatKcal, formatMass } from '../../lib/format';
import { foodPer100, previewFor, quantityError, quantityShortcuts, toMealLabel } from '../../lib/nutrition';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { UnitInput } from '../UnitInput';
import { useToast } from '../Toast';
import { SourceBadge } from './FoodRow';
import { IconStar } from './icons';
import { MacroLine } from './MacroLine';

interface QuantitySheetProps {
  food: Food | null;
  date: string;
  meal: MealKey;
  origin: EntryOrigin;
  onClose: () => void;
  onAdded: (entry: DiaryEntry) => void;
  /** Quantité initiale (par défaut : portion si connue, sinon 100 g). */
  initialQuantity?: number;
}

/** Écran de quantité : saisie en g, raccourcis, aperçu recalculé en direct, favori, ajout au repas. */
export function QuantitySheet({ food, onClose, ...rest }: QuantitySheetProps) {
  return (
    <BottomSheet open={food !== null} onClose={onClose} title={food?.name ?? ''}>
      {food && <QuantityForm key={food.id} food={food} onClose={onClose} {...rest} />}
    </BottomSheet>
  );
}

function QuantityForm({
  food,
  date,
  meal,
  origin,
  onAdded,
  initialQuantity,
}: Omit<QuantitySheetProps, 'food'> & { food: Food }) {
  const { t } = useTranslation(['journal', 'common']);
  const toast = useToast();
  const [qty, setQty] = useState<number | null>(initialQuantity ?? food.serving_g ?? 100);
  const [favorite, setFavorite] = useState(food.favorite);
  const [submitted, setSubmitted] = useState(false);
  const add = useAddEntry();
  const toggleFav = useToggleFoodFavorite();

  const preview = previewFor(foodPer100(food), qty);
  const qtyErr = quantityError(qty);

  const submit = () => {
    setSubmitted(true);
    if (qtyErr || qty === null) return;
    add.mutate(
      { date, meal, quantity_g: qty, food_id: food.id, origin },
      { onSuccess: (entry) => onAdded(entry) },
    );
  };

  const onToggleFavorite = () => {
    const next = !favorite;
    setFavorite(next);
    toggleFav.mutate(
      { id: food.id, favorite: next },
      {
        onSuccess: () => toast.show(next ? t('food.addedFavorite') : t('food.removedFavorite'), { variant: 'success' }),
        onError: (e) => {
          setFavorite(!next);
          toast.show(errorMessage(e), { variant: 'error' });
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-4 pb-2">
      <div className="flex items-center gap-2 text-sm text-muted">
        <SourceBadge source={food.source} />
        <span className="min-w-0 flex-1 truncate">{food.brand ?? t('food.per100', { kcal: formatKcal(food.kcal) })}</span>
        <button
          type="button"
          onClick={onToggleFavorite}
          aria-label={favorite ? t('food.removeFavorite') : t('food.addFavorite')}
          aria-pressed={favorite}
          data-testid="qty-favorite"
          className={cn(
            'flex min-h-touch min-w-touch items-center justify-center rounded-full active:bg-surface2',
            favorite ? 'text-accent' : 'text-muted',
          )}
        >
          <IconStar filled={favorite} />
        </button>
      </div>

      <UnitInput
        quantity="mass"
        label={t('food.quantity')}
        value={qty}
        onChange={setQty}
        data-testid="qty-input"
        error={submitted || (qty !== null && qtyErr) ? qtyErr : null}
        onFocus={(e) => e.currentTarget.select()}
      />

      <div className="flex flex-wrap gap-2" role="group" aria-label={t('food.quickQuantities')}>
        {quantityShortcuts(food).map((s) => {
          const active = qty !== null && Math.abs(qty - s.grams) < 0.01;
          return (
            <button
              key={`${s.serving ?? ''}-${s.grams}`}
              type="button"
              onClick={() => setQty(s.grams)}
              aria-pressed={active}
              className={cn(
                'min-h-touch rounded-full border px-4 text-sm font-medium',
                active ? 'border-accent bg-accent/10 text-accent' : 'border-border bg-surface2 text-text',
              )}
            >
              {s.serving ?? formatMass(s.grams, 0)}
              {s.serving && <span className="text-muted"> · {formatMass(s.grams, 0)}</span>}
            </button>
          );
        })}
      </div>

      {(food.serving_source === 'menuch' || food.source === 'ciqual' || (food.dish && food.serving_g === null)) && (
        <p className="text-sm text-muted" data-testid="qty-source-note">
          {food.serving_source === 'menuch' ? t('food.portionMenuch') : food.dish && food.serving_g === null ? t('food.portionNone') : ''}
          {food.serving_source === 'menuch' || (food.dish && food.serving_g === null) ? ' ' : ''}
          {food.source === 'ciqual' && t('food.sourceCiqual')}
        </p>
      )}

      <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
        <p className="text-3xl font-bold tabular-nums" data-testid="qty-preview-kcal">
          {preview ? formatKcal(preview.kcal) : '–'}
        </p>
        {preview && <MacroLine protein={preview.protein_g} carbs={preview.carbs_g} fat={preview.fat_g} className="mt-1 text-muted" />}
      </div>

      {add.isError && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(add.error)}
        </p>
      )}

      <Button size="lg" block loading={add.isPending} onClick={submit} data-testid="qty-submit">
        {t('food.addTo', { meal: toMealLabel(meal) })}
      </Button>
    </div>
  );
}
