import { useState, type FormEvent } from 'react';
import type { Macros } from '@shared/types';
import { useAddEntry } from '../../api/diary';
import { useCreateFood } from '../../api/foods';
import { errorMessage } from '../../api/client';
import { Button, Input, NumberField, SegmentedControl } from '../../components';
import { MacroLine } from '../../components/food';
import { formatGrams, formatKcal } from '../../lib/format';
import {
  manualPer100,
  previewFor,
  quantityError,
  quickAddEntry,
  toMealLabel,
  type ManualBasis,
  type NutrientValues,
} from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

export interface ManualPrefill {
  name?: string;
  barcode?: string;
  saveAsFood?: boolean;
}

const EMPTY: NutrientValues = {
  kcal: null,
  protein_g: null,
  carbs_g: null,
  fat_g: null,
  fiber_g: null,
  sugars_g: null,
  sat_fat_g: null,
  salt_g: null,
};

interface ManualTabProps {
  ctx: AddContext;
  prefill: ManualPrefill | null;
}

export function ManualTab({ ctx, prefill }: ManualTabProps) {
  const barcode = prefill?.barcode ?? null;
  const [name, setName] = useState(prefill?.name ?? '');
  const [brand, setBrand] = useState('');
  const [qty, setQty] = useState<number | null>(100);
  // Étiquette d'un produit scanné : valeurs pour 100 g par défaut.
  const [basis, setBasis] = useState<ManualBasis>(barcode ? 'per100' : 'portion');
  const [values, setValues] = useState<NutrientValues>(EMPTY);
  const [showMore, setShowMore] = useState(false);
  const [saveAsFood, setSaveAsFood] = useState(prefill?.saveAsFood ?? false);
  const [submitted, setSubmitted] = useState(false);
  const [quickKcal, setQuickKcal] = useState<number | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);

  const createFood = useCreateFood();
  const addEntry = useAddEntry();
  const addQuick = useAddEntry();

  const set = (k: keyof NutrientValues) => (v: number | null) => setValues((cur) => ({ ...cur, [k]: v }));

  const qtyErr = quantityError(qty);
  const nameErr = name.trim() ? null : 'Indiquez le nom de l’aliment.';
  const kcalErr = values.kcal === null ? 'Indiquez les calories.' : null;
  const computed = qty !== null && !qtyErr ? manualPer100(values, qty, basis) : null;
  const per100Err = !kcalErr && computed ? computed.error : null;
  const preview = computed && !computed.error ? previewFor(computed.per100, qty) : null;
  const pending = createFood.isPending || addEntry.isPending;
  const mutationError = createFood.error ?? addEntry.error;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (nameErr || qtyErr || kcalErr || !computed || computed.error || qty === null) return;
    const per100: Macros = computed.per100;
    const trimmed = name.trim();
    try {
      if (saveAsFood) {
        const food = await createFood.mutateAsync({
          name: trimmed,
          brand: brand.trim() || null,
          category: null,
          barcode,
          serving_g: null,
          serving_label: null,
          micros: {},
          ...per100,
        });
        await addEntry.mutateAsync({
          date: ctx.date,
          meal: ctx.meal,
          quantity_g: qty,
          food_id: food.id,
          origin: barcode ? 'barcode' : 'manual',
        });
      } else {
        await addEntry.mutateAsync({
          date: ctx.date,
          meal: ctx.meal,
          quantity_g: qty,
          name: trimmed,
          per100,
          origin: 'manual',
        });
      }
      ctx.done(`« ${trimmed} » ajouté ${toMealLabel(ctx.meal)}.`);
    } catch {
      // Erreur affichée sous le formulaire.
    }
  };

  const submitQuick = () => {
    if (quickKcal === null || !(quickKcal > 0)) {
      setQuickError('Indiquez un nombre de kcal supérieur à 0.');
      return;
    }
    if (quickKcal > 10_000) {
      setQuickError('Maximum 10 000 kcal.');
      return;
    }
    setQuickError(null);
    const { quantity_g, per100 } = quickAddEntry(quickKcal);
    addQuick.mutate(
      { date: ctx.date, meal: ctx.meal, quantity_g, name: 'Ajout rapide', per100, origin: 'quick' },
      { onSuccess: () => ctx.done(`${formatKcal(quickKcal)} ajoutées ${toMealLabel(ctx.meal)}.`) },
    );
  };

  const unit = basis === 'per100' ? 'pour 100 g' : 'pour la quantité';
  const showErr = (err: string | null) => (submitted ? err : null);

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {barcode && (
          <p className="rounded-xl bg-surface2 px-3 py-2 text-sm text-muted">
            Nouvel aliment pour le code-barres <span className="font-semibold tabular-nums text-text">{barcode}</span>.
            Recopiez les valeurs de l’étiquette.
          </p>
        )}
        <Input
          label="Nom"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          autoComplete="off"
          error={showErr(nameErr)}
          data-testid="manual-name"
        />
        {(saveAsFood || barcode) && (
          <Input label="Marque (facultatif)" value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={120} />
        )}
        <NumberField
          label="Quantité consommée"
          value={qty}
          onChange={setQty}
          unit="g"
          decimals={1}
          error={submitted || (qty !== null && qtyErr) ? qtyErr : null}
          data-testid="manual-qty"
        />
        <SegmentedControl
          kind="radio"
          size="sm"
          ariaLabel="Valeurs saisies"
          value={basis}
          onChange={setBasis}
          testIdPrefix="manual-basis"
          options={[
            { value: 'portion', label: 'Pour la quantité' },
            { value: 'per100', label: 'Pour 100 g' },
          ]}
        />
        <div className="grid grid-cols-2 gap-3">
          <NumberField
            className="col-span-2"
            label={`Énergie (${unit})`}
            value={values.kcal}
            onChange={set('kcal')}
            unit="kcal"
            decimals={1}
            error={showErr(kcalErr)}
            data-testid="manual-kcal"
          />
          <NumberField label="Protéines" value={values.protein_g} onChange={set('protein_g')} unit="g" decimals={1} data-testid="manual-protein" />
          <NumberField label="Glucides" value={values.carbs_g} onChange={set('carbs_g')} unit="g" decimals={1} data-testid="manual-carbs" />
          <NumberField label="Lipides" value={values.fat_g} onChange={set('fat_g')} unit="g" decimals={1} data-testid="manual-fat" />
          {showMore && (
            <>
              <NumberField label="Fibres" value={values.fiber_g} onChange={set('fiber_g')} unit="g" decimals={1} />
              <NumberField label="dont sucres" value={values.sugars_g} onChange={set('sugars_g')} unit="g" decimals={1} />
              <NumberField label="AG saturés" value={values.sat_fat_g} onChange={set('sat_fat_g')} unit="g" decimals={1} />
              <NumberField label="Sel" value={values.salt_g} onChange={set('salt_g')} unit="g" decimals={2} />
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          aria-expanded={showMore}
          className="min-h-[48px] self-start text-sm font-semibold text-accent"
        >
          {showMore ? 'Masquer les détails' : 'Fibres, sucres, AG saturés, sel…'}
        </button>

        <label className="flex min-h-[48px] items-center gap-3">
          <input
            type="checkbox"
            checked={saveAsFood}
            onChange={(e) => setSaveAsFood(e.target.checked)}
            disabled={!!barcode}
            className="h-6 w-6 accent-[#C6FF3D]"
            data-testid="manual-save-food"
          />
          <span>
            Enregistrer comme aliment personnel
            <span className="block text-sm text-muted">Retrouvable ensuite dans la recherche{barcode ? ' et au scan' : ''}.</span>
          </span>
        </label>

        <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
          <p className="text-sm text-muted">Pour {qty !== null && !qtyErr ? formatGrams(qty) : 'la quantité'}</p>
          <p className="text-2xl font-bold tabular-nums" data-testid="manual-preview-kcal">
            {preview ? formatKcal(preview.kcal) : '–'}
          </p>
          {preview && <MacroLine protein={preview.protein_g} carbs={preview.carbs_g} fat={preview.fat_g} className="text-muted" />}
        </div>

        {per100Err && (
          <p role="alert" className="text-sm text-danger">
            {per100Err}
          </p>
        )}
        {mutationError && (
          <p role="alert" className="text-sm text-danger">
            {errorMessage(mutationError)}
          </p>
        )}
        <Button type="submit" size="lg" block loading={pending} data-testid="manual-submit">
          Ajouter {toMealLabel(ctx.meal)}
        </Button>
      </form>

      {!barcode && (
        <section className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-surface p-4" aria-labelledby="quick-title">
          <h2 id="quick-title" className="font-semibold">
            Ajout rapide de calories
          </h2>
          <p className="text-sm text-muted">Seulement des kcal, sans détail (ex. un repas pris à l’extérieur).</p>
          <div className="flex items-start gap-2">
            <NumberField
              className="flex-1"
              aria-label="Calories à ajouter"
              value={quickKcal}
              onChange={setQuickKcal}
              unit="kcal"
              integer
              error={quickError ?? (addQuick.isError ? errorMessage(addQuick.error) : null)}
              data-testid="quick-kcal"
            />
            <Button variant="secondary" onClick={submitQuick} loading={addQuick.isPending} data-testid="quick-submit">
              Ajouter
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
