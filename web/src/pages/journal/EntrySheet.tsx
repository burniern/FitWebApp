import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DiaryEntry, DiaryEntryUpdate, MealKey } from '@shared/types';
import { useDeleteEntry, useUpdateEntry } from '../../api/diary';
import { errorMessage } from '../../api/client';
import { BottomSheet, Button, UnitInput, useToast } from '../../components';
import { MacroLine } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { useMealLabel } from '../../lib/meals';
import { previewFor, quantityError } from '../../lib/nutrition';

interface EntrySheetProps {
  entry: DiaryEntry | null;
  onClose: () => void;
}

/** Feuille d'édition d'une entrée : quantité (aperçu en direct), repas, suppression. */
export function EntrySheet({ entry, onClose }: EntrySheetProps) {
  return (
    <BottomSheet open={entry !== null} onClose={onClose} title={entry?.name ?? ''}>
      {entry && <EntryForm key={entry.id} entry={entry} onClose={onClose} />}
    </BottomSheet>
  );
}

/**
 * Choix du repas : repas activés dans les préférences (prises supplémentaires comprises), plus le repas courant
 * s'il a été désactivé depuis.
 */
export function MealPicker({ value, onChange, label }: { value: MealKey; onChange: (m: MealKey) => void; label?: string }) {
  const { t } = useTranslation('journal');
  const mealName = useMealLabel();
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium text-muted">{label ?? t('entry.meal')}</legend>
      <div role="radiogroup" aria-label={label ?? t('entry.meal')} className="grid grid-cols-2 gap-2">
        {mealName.journal([value]).map((m) => (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={value === m.key}
            onClick={() => onChange(m.key)}
            data-testid={`meal-choice-${m.key}`}
            className={cn(
              'min-h-touch break-words rounded-xl border px-3 py-1 text-sm font-semibold',
              value === m.key ? 'border-accent bg-accent/10 text-accent' : 'border-border bg-surface2 text-text hover:bg-border/40',
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function EntryForm({ entry, onClose }: { entry: DiaryEntry; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const quick = entry.origin === 'quick';
  const [qty, setQty] = useState<number | null>(entry.quantity_g);
  const [meal, setMeal] = useState<MealKey>(entry.meal);
  const update = useUpdateEntry();
  const del = useDeleteEntry();

  const preview = previewFor(entry.per100, qty);
  const qtyErr = quick ? null : quantityError(qty);
  const patch: DiaryEntryUpdate = {};
  if (meal !== entry.meal) patch.meal = meal;
  if (!quick && qty !== null && Math.abs(qty - entry.quantity_g) > 1e-6) patch.quantity_g = Math.round(qty * 100) / 100;
  const changed = Object.keys(patch).length > 0;

  const save = () => {
    if (qtyErr) return;
    if (!changed) {
      onClose();
      return;
    }
    update.mutate(
      { id: entry.id, patch },
      {
        onSuccess: () => {
          toast.show(t('entry.updated'), { variant: 'success' });
          onClose();
        },
      },
    );
  };

  const remove = () => {
    del.mutate(entry.id, {
      onSuccess: () => {
        toast.show(t('entry.deleted', { name: entry.name }), { variant: 'success' });
        onClose();
      },
    });
  };

  const error = update.error ?? del.error;

  return (
    <div className="flex flex-col gap-4 pb-3">
      {!quick && (
        <UnitInput
          quantity="mass"
          label={t('entry.quantity')}
          value={qty}
          onChange={setQty}
          data-testid="entry-qty"
          error={qtyErr}
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
        <p className="text-3xl font-bold tabular-nums" data-testid="entry-preview-kcal">
          {preview ? formatKcal(preview.kcal) : '–'}
        </p>
        {preview && !quick && (
          <MacroLine protein={preview.protein_g} carbs={preview.carbs_g} fat={preview.fat_g} className="mt-1 text-muted" />
        )}
      </div>
      <MealPicker value={meal} onChange={setMeal} />
      {error && (
        <p role="alert" className="text-sm text-danger">
          {errorMessage(error)}
        </p>
      )}
      <Button size="lg" block onClick={save} loading={update.isPending} disabled={!!qtyErr} data-testid="entry-save">
        {t('entry.save')}
      </Button>
      <Button variant="danger" block onClick={remove} loading={del.isPending} data-testid="entry-delete">
        {t('entry.delete')}
      </Button>
    </div>
  );
}
