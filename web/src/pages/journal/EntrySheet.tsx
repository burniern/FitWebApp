import { useMealLabel } from '../../lib/meals';
import { useState } from 'react';
import type { DiaryEntry, DiaryEntryUpdate, Meal } from '@shared/types';
import { useDeleteEntry, useUpdateEntry } from '../../api/diary';
import { errorMessage } from '../../api/client';
import { BottomSheet, Button, NumberField, useToast } from '../../components';
import { MacroLine } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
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

export function MealPicker({ value, onChange, label = 'Repas' }: { value: Meal; onChange: (m: Meal) => void; label?: string }) {
  const mealName = useMealLabel();
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-2 gap-2">
      {mealName.standard().map((m) => (
        <button
          key={m.key}
          type="button"
          role="radio"
          aria-checked={value === m.key}
          onClick={() => onChange(m.key)}
          data-testid={`meal-choice-${m.key}`}
          className={cn(
            'min-h-touch rounded-xl border px-3 text-sm font-semibold',
            value === m.key ? 'border-accent bg-accent/10 text-accent' : 'border-border bg-surface2 text-text',
          )}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}

function EntryForm({ entry, onClose }: { entry: DiaryEntry; onClose: () => void }) {
  const toast = useToast();
  const quick = entry.origin === 'quick';
  const [qty, setQty] = useState<number | null>(entry.quantity_g);
  const [meal, setMeal] = useState<Meal>(entry.meal);
  const update = useUpdateEntry();
  const del = useDeleteEntry();

  const preview = previewFor(entry.per100, qty);
  const qtyErr = quickErr(quick, qty);
  const patch: DiaryEntryUpdate = {};
  if (meal !== entry.meal) patch.meal = meal;
  if (!quick && qty !== null && qty !== entry.quantity_g) patch.quantity_g = qty;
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
          toast.show('Entrée modifiée.', { variant: 'success' });
          onClose();
        },
      },
    );
  };

  const remove = () => {
    del.mutate(entry.id, {
      onSuccess: () => {
        toast.show(`« ${entry.name} » supprimé du journal.`, { variant: 'success' });
        onClose();
      },
    });
  };

  const error = update.error ?? del.error;

  return (
    <div className="flex flex-col gap-4 pb-3">
      {!quick && (
        <NumberField
          label="Quantité"
          value={qty}
          onChange={setQty}
          unit="g"
          decimals={1}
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
        Enregistrer
      </Button>
      <Button variant="danger" block onClick={remove} loading={del.isPending} data-testid="entry-delete">
        Supprimer du journal
      </Button>
    </div>
  );
}

function quickErr(quick: boolean, qty: number | null): string | null {
  return quick ? null : quantityError(qty);
}
