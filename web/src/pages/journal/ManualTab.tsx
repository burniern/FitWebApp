import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Macros } from '@shared/types';
import { useAddEntry } from '../../api/diary';
import { useCreateFood } from '../../api/foods';
import { errorMessage } from '../../api/client';
import { Button, Input, NumberField, SegmentedControl, UnitInput } from '../../components';
import { MacroLine, MoreOptions } from '../../components/food';
import { formatKcal, formatMass } from '../../lib/format';
import { displayUnit } from '../../lib/units';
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
  const { t } = useTranslation(['journal', 'common']);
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

  const g = t('common:units.g');
  const set = (k: keyof NutrientValues) => (v: number | null) => setValues((cur) => ({ ...cur, [k]: v }));

  const qtyErr = quantityError(qty);
  const nameErr = name.trim() ? null : t('manual.nameRequired');
  const kcalErr = values.kcal === null ? t('manual.kcalRequired') : null;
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
      ctx.done(t('add.added', { name: trimmed, into: toMealLabel(ctx.meal) }));
    } catch {
      // Erreur affichée sous le formulaire.
    }
  };

  const submitQuick = () => {
    if (quickKcal === null || !(quickKcal > 0)) {
      setQuickError(t('quick.required'));
      return;
    }
    if (quickKcal > 10_000) {
      setQuickError(t('quick.max', { max: formatKcal(10_000) }));
      return;
    }
    setQuickError(null);
    const { quantity_g, per100 } = quickAddEntry(quickKcal);
    addQuick.mutate(
      { date: ctx.date, meal: ctx.meal, quantity_g, name: t('quick.entryName'), per100, origin: 'quick' },
      { onSuccess: () => ctx.done(t('quick.added', { energy: formatKcal(quickKcal), into: toMealLabel(ctx.meal) })) },
    );
  };

  const per = basis === 'per100' ? t('manual.per100') : t('manual.perQuantity');
  const showErr = (err: string | null) => (submitted ? err : null);

  return (
    <div className="flex flex-col gap-6">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4" noValidate>
        {barcode && (
          <p className="rounded-xl bg-surface2 px-3 py-2 text-sm text-muted">
            {t('manual.barcodeIntro')} <span className="font-semibold tabular-nums text-text">{barcode}</span>.{' '}
            {t('manual.barcodeHint')}
          </p>
        )}
        <Input
          label={t('manual.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={200}
          autoComplete="off"
          error={showErr(nameErr)}
          data-testid="manual-name"
        />
        {(saveAsFood || barcode) && (
          <Input label={t('manual.brand')} value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={120} />
        )}
        <UnitInput
          quantity="mass"
          label={t('manual.quantity')}
          value={qty}
          onChange={setQty}
          error={submitted || (qty !== null && qtyErr) ? qtyErr : null}
          data-testid="manual-qty"
        />
        <MoreOptions testId="manual-basis-more">
          <SegmentedControl
            kind="radio"
            size="sm"
            ariaLabel={t('manual.basis')}
            value={basis}
            onChange={setBasis}
            testIdPrefix="manual-basis"
            options={[
              { value: 'portion', label: t('manual.basisQuantity') },
              { value: 'per100', label: t('manual.basisPer100') },
            ]}
          />
        </MoreOptions>
        <div className="grid grid-cols-2 gap-3">
          <UnitInput
            quantity="energy"
            className="col-span-2"
            label={t('manual.energy', { per })}
            value={values.kcal}
            onChange={set('kcal')}
            decimals={1}
            error={showErr(kcalErr)}
            data-testid="manual-kcal"
          />
          <NumberField label={t('common:macros.protein')} value={values.protein_g} onChange={set('protein_g')} unit={g} decimals={1} data-testid="manual-protein" />
          <NumberField label={t('common:macros.carbs')} value={values.carbs_g} onChange={set('carbs_g')} unit={g} decimals={1} data-testid="manual-carbs" />
          <NumberField label={t('common:macros.fat')} value={values.fat_g} onChange={set('fat_g')} unit={g} decimals={1} data-testid="manual-fat" />
          {showMore && (
            <>
              <NumberField label={t('common:macros.fiber')} value={values.fiber_g} onChange={set('fiber_g')} unit={g} decimals={1} />
              <NumberField label={t('nutrients.sugars')} value={values.sugars_g} onChange={set('sugars_g')} unit={g} decimals={1} />
              <NumberField label={t('nutrients.satFatShort')} value={values.sat_fat_g} onChange={set('sat_fat_g')} unit={g} decimals={1} />
              <NumberField label={t('nutrients.salt')} value={values.salt_g} onChange={set('salt_g')} unit={g} decimals={2} />
            </>
          )}
        </div>
        <button
          type="button"
          onClick={() => setShowMore((v) => !v)}
          aria-expanded={showMore}
          className="min-h-touch self-start rounded-lg px-1 text-sm font-semibold text-accent hover:underline"
        >
          {showMore ? t('manual.hideDetails') : t('manual.showDetails')}
        </button>

        <MoreOptions testId="manual-save-more">
        <label className="flex min-h-touch items-center gap-3">
          <input
            type="checkbox"
            checked={saveAsFood}
            onChange={(e) => setSaveAsFood(e.target.checked)}
            disabled={!!barcode}
            className="h-6 w-6 accent-accent"
            data-testid="manual-save-food"
          />
          <span>
            {t('manual.saveAsFood')}
            <span className="block text-sm text-muted">{barcode ? t('manual.saveAsFoodHintScan') : t('manual.saveAsFoodHint')}</span>
          </span>
        </label>
        </MoreOptions>

        <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
          <p className="text-sm text-muted">{qty !== null && !qtyErr ? t('manual.previewFor', { qty: formatMass(qty) }) : t('manual.previewForQuantity')}</p>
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
          {t('food.addTo', { meal: toMealLabel(ctx.meal) })}
        </Button>
      </form>

      {!barcode && (
        <section className="flex flex-col gap-3 rounded-2xl border border-divider bg-surface p-4" aria-labelledby="quick-title">
          <h2 id="quick-title" className="font-semibold">
            {t('quick.title')}
          </h2>
          <p className="text-sm text-muted">{t('quick.text', { unit: displayUnit('energy') })}</p>
          <div className="flex items-start gap-2">
            <UnitInput
              quantity="energy"
              className="flex-1"
              aria-label={t('quick.label')}
              value={quickKcal}
              onChange={setQuickKcal}
              error={quickError ?? (addQuick.isError ? errorMessage(addQuick.error) : null)}
              data-testid="quick-kcal"
            />
            <Button variant="secondary" onClick={submitQuick} loading={addQuick.isPending} data-testid="quick-submit">
              {t('common:actions.add')}
            </Button>
          </div>
        </section>
      )}
    </div>
  );
}
