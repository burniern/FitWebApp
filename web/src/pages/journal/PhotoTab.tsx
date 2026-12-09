import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import type { Food, Macros, PhotoAnalysis, PhotoAnalysisItem, PhotoLearnItem, PhotoMemoryApplied } from '@shared/types';
import { SEARCH_MIN_CHARS, useFoodSearch } from '../../api/foods';
import { useLearnPhoto } from '../../api/nutritionPlus';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { useAddEntries } from '../../api/diary';
import { useAnalyzePhoto } from '../../api/foods';
import { errorMessage, isApiError } from '../../api/client';
import { BottomSheet, Button, Input, NumberField, Spinner, UnitInput } from '../../components';
import { IconJournal, IconPlus, IconTrash } from '../../components/icons';
import { FoodRow, IconCamera, MacroLine } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { compressImage, ImageCompressionError } from '../../lib/image';
import { foodPer100, isValidQuantity, itemsTotals, per100Error, previewFor, quantityError, toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';
import { AiRemainingNote, type AiFeatureState } from '../../components/AiFeature';
import { aiQuotaErrorMessage } from '../../lib/ai';
import { queryKeys } from '../../api/hooks';
import { useQueryClient } from '@tanstack/react-query';

/** Message français pour une erreur d'analyse photo. */
export function photoErrorMessage(e: unknown): string {
  if (e instanceof ImageCompressionError) return i18n.t('journal:photo.errors.unreadable');
  if (isApiError(e)) {
    switch (e.code) {
      case 'AI_DISABLED':
        return i18n.t('journal:photo.errors.disabled');
      case 'AI_UNRECOGNIZED':
        return i18n.t('journal:photo.errors.unrecognized');
      case 'AI_QUOTA':
        return i18n.t('journal:photo.errors.quota');
      case 'NETWORK':
        return i18n.t('journal:photo.errors.network');
      case 'AI_ERROR':
        // Message précis du serveur (clé refusée, service indisponible, réponse invalide…).
        return e.message || i18n.t('journal:photo.errors.failed');
      default:
        return e.message;
    }
  }
  return errorMessage(e);
}

export interface EditableItem {
  key: number;
  name: string;
  quantity_g: number | null;
  per100: Macros;
  confidence: PhotoAnalysisItem['confidence'] | null;
  /** Proposition d'origine de l'IA (avant correction) : base de la mémoire des corrections (phase 19). */
  ai_name: string | null;
  ai_quantity_g: number | null;
  /** Aliment du catalogue choisi en remplacement. */
  food_id: number | null;
  /** Correction mémorisée appliquée par le serveur (annulable). */
  memory: PhotoMemoryApplied | null;
  undone: boolean;
}

/** Macros seules d'un aliment (l'analyse photo ne porte pas de micronutriments). */
function macrosOf(food: Food): Macros {
  const { micros: _micros, ...m } = foodPer100(food);
  return m;
}

/** Corrections à mémoriser : aliments proposés par l'IA, avec leurs valeurs finales. */
export function learnItems(items: readonly EditableItem[]): PhotoLearnItem[] {
  return items.flatMap((it) =>
    it.ai_name && it.ai_quantity_g && isValidQuantity(it.quantity_g) && it.name.trim()
      ? [
          {
            ai_name: it.ai_name,
            ai_quantity_g: it.ai_quantity_g,
            name: it.name.trim(),
            quantity_g: it.quantity_g,
            food_id: it.food_id,
            per100: it.per100,
            ...(it.undone ? { undone: true } : {}),
          },
        ]
      : [],
  );
}

const CONFIDENCE_CLASSES: Record<PhotoAnalysisItem['confidence'], string> = {
  high: 'border-accent/40 text-accent',
  medium: 'border-carbs/40 text-carbs',
  low: 'border-danger/40 text-danger',
};

let nextKey = 1;

export function toEditable(analysis: PhotoAnalysis): EditableItem[] {
  return analysis.items.map((it) => ({
    key: nextKey++,
    name: it.name,
    quantity_g: it.quantity_g,
    per100: { ...it.per100 },
    confidence: it.confidence,
    ai_name: it.memory?.original.name ?? it.name,
    ai_quantity_g: it.memory?.original.quantity_g ?? it.quantity_g,
    food_id: it.food_id ?? null,
    memory: it.memory ?? null,
    undone: false,
  }));
}

function itemError(it: EditableItem): string | null {
  if (!it.name.trim()) return i18n.t('journal:photo.nameRequired');
  return quantityError(it.quantity_g) ?? per100Error(it.per100);
}

type Phase = 'idle' | 'compressing' | 'analyzing' | 'result';

export function PhotoTab({ ctx, ai, onManual }: { ctx: AddContext; ai: AiFeatureState; onManual: () => void }) {
  const { t } = useTranslation(['journal', 'common']);
  const inputRef = useRef<HTMLInputElement>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<PhotoAnalysis | null>(null);
  const [items, setItems] = useState<EditableItem[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const analyze = useAnalyzePhoto();
  const qc = useQueryClient();
  const addAll = useAddEntries();
  const learn = useLearnPhoto();
  const [replacing, setReplacing] = useState<number | null>(null);

  useEffect(
    () => () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [previewUrl],
  );

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setAnalysis(null);
    setItems([]);
    setSubmitted(false);
    setPhase('compressing');
    try {
      const blob = await compressImage(file);
      setPreviewUrl(URL.createObjectURL(blob));
      setPhase('analyzing');
      const result = await analyze.mutateAsync(blob);
      setAnalysis(result);
      setItems(toEditable(result));
      setPhase('result');
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    } catch (e) {
      setError(aiQuotaErrorMessage(e, 'photo', ai.status) ?? photoErrorMessage(e));
      setPhase('idle');
      // Quota ou budget atteint entre-temps : la capacité IA est rafraîchie (l'onglet propose alors les alternatives).
      void qc.invalidateQueries({ queryKey: queryKeys.me });
    } finally {
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  const update = (key: number, patch: Partial<Omit<EditableItem, 'per100'>> & { per100?: Partial<Macros> }) =>
    setItems((cur) =>
      cur.map((it) =>
        it.key === key ? { ...it, ...patch, per100: patch.per100 ? { ...it.per100, ...patch.per100 } : it.per100 } : it,
      ),
    );

  const addManualItem = () =>
    setItems((cur) => [
      ...cur,
      {
        key: nextKey++,
        name: '',
        quantity_g: 100,
        per100: { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null },
        confidence: null,
        ai_name: null,
        ai_quantity_g: null,
        food_id: null,
        memory: null,
        undone: false,
      },
    ]);

  const totals = itemsTotals(items);
  const invalid = items.some((it) => itemError(it) !== null);

  const submit = () => {
    setSubmitted(true);
    if (items.length === 0 || invalid) return;
    addAll.mutate(
      items.map((it) => ({
        date: ctx.date,
        meal: ctx.meal,
        quantity_g: it.quantity_g!,
        name: it.name.trim(),
        per100: it.per100,
        origin: 'photo' as const,
      })),
      {
        onSuccess: (created) => {
          // Mémoire des corrections : en arrière-plan, sans bloquer l'ajout (aucun appel à l'IA).
          const toLearn = learnItems(items);
          if (toLearn.length > 0) learn.mutate(toLearn);
          ctx.done(t('add.addedCount', { count: created.length, into: toMealLabel(ctx.meal) }));
        },
      },
    );
  };

  const busy = phase === 'compressing' || phase === 'analyzing';

  return (
    <div className="flex flex-col gap-4">
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-label={t('photo.input')}
        data-testid="photo-input"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      {previewUrl ? (
        <div className="relative overflow-hidden rounded-2xl bg-surface2">
          <img src={previewUrl} alt={t('photo.input')} className={cn('max-h-72 w-full object-cover', busy && 'opacity-50')} />
          {busy && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center" role="status">
              <Spinner size={36} className="text-accent" />
              <p className="font-semibold">{t('photo.analyzing')}</p>
              <p className="px-6 text-sm text-muted">{t('photo.duration')}</p>
            </div>
          )}
        </div>
      ) : busy ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center" role="status">
          <Spinner size={36} className="text-accent" />
          <p className="font-semibold">{phase === 'compressing' ? t('photo.preparing') : t('photo.analyzing')}</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface2 text-accent">
            <IconCamera />
          </span>
          <p className="font-semibold">{t('photo.introTitle')}</p>
          <p className="text-sm text-muted">{t('photo.introText')}</p>
        </div>
      )}

      {error && (
        <p role="alert" data-testid="photo-error" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm">
          {error}
        </p>
      )}

      {!busy && phase !== 'result' && <AiRemainingNote state={ai} />}

      {!busy && (
        <Button
          variant={phase === 'result' ? 'secondary' : 'primary'}
          size="lg"
          block
          icon={<IconCamera size={20} />}
          onClick={() => inputRef.current?.click()}
          data-testid="photo-pick"
        >
          {previewUrl ? t('photo.change') : t('photo.pick')}
        </Button>
      )}

      {!busy && phase !== 'result' && (
        <Button variant="ghost" block icon={<IconJournal size={20} />} onClick={onManual} data-testid="photo-manual">
          {t('photo.manualInstead')}
        </Button>
      )}

      {phase === 'result' && analysis && (
        <>
          <div>
            <p className="mb-1 inline-flex items-center gap-1 rounded-md border border-border px-1.5 text-xs font-semibold text-muted">
              {t('photo.aiBadge')}
            </p>
            <p className="font-semibold">{analysis.description}</p>
            {analysis.notes && <p className="mt-1 text-sm text-muted">{analysis.notes}</p>}
          </div>

          <ul className="flex flex-col gap-3">
            {items.map((it) => {
              const err = submitted ? itemError(it) : null;
              const p = previewFor(it.per100, it.quantity_g);
              return (
                <li key={it.key} data-testid="photo-item" className="flex flex-col gap-3 rounded-2xl border border-divider bg-surface p-3">
                  <div className="flex items-start gap-2">
                    <Input
                      className="flex-1"
                      aria-label={t('photo.itemName')}
                      placeholder={t('photo.itemName')}
                      value={it.name}
                      onChange={(e) => update(it.key, { name: e.target.value, food_id: null })}
                      data-testid="photo-item-name"
                    />
                    <button
                      type="button"
                      onClick={() => setItems((cur) => cur.filter((x) => x.key !== it.key))}
                      aria-label={t('photo.remove', { name: it.name || t('photo.thisItem') })}
                      data-testid="photo-item-remove"
                      className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted active:bg-surface2"
                    >
                      <IconTrash size={20} />
                    </button>
                  </div>
                  {it.memory && (
                    <div
                      className="flex flex-wrap items-center gap-2 rounded-xl border border-accent/30 bg-accent/10 px-3 py-1 text-sm"
                      data-testid="photo-item-memory"
                    >
                      <span className="flex-1">
                        {t('photo.memory', { name: it.memory.original.name })}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          update(it.key, {
                            name: it.memory!.original.name,
                            quantity_g: it.memory!.original.quantity_g,
                            per100: it.memory!.original.per100,
                            food_id: null,
                            memory: null,
                            undone: true,
                          })
                        }
                        className="min-h-touch rounded-full px-3 font-semibold text-accent underline"
                        data-testid="photo-item-memory-undo"
                      >
                        {t('photo.memoryUndo')}
                      </button>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    {it.confidence && (
                      <span className={cn('rounded-md border px-1.5 text-xs font-semibold', CONFIDENCE_CLASSES[it.confidence])}>
                        {t(`photo.confidence.${it.confidence}`)}
                      </span>
                    )}
                    <span className="ms-auto text-sm tabular-nums" data-testid="photo-item-kcal">
                      {p ? formatKcal(p.kcal) : '–'}
                    </span>
                  </div>
                  <UnitInput
                    quantity="mass"
                    label={t('food.quantity')}
                    value={it.quantity_g}
                    onChange={(v) => update(it.key, { quantity_g: v })}
                    data-testid="photo-item-qty"
                  />
                  {it.ai_name && (
                    <Button variant="ghost" onClick={() => setReplacing(it.key)} data-testid="photo-item-replace">
                      {t('photo.replace')}
                    </Button>
                  )}
                  <p className="-mb-1 text-sm font-semibold text-muted">{t('photo.per100')}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <UnitInput
                      quantity="energy"
                      label={t('nutrients.energy')}
                      value={it.per100.kcal}
                      onChange={(v) => update(it.key, { per100: { kcal: v ?? 0 } })}
                      decimals={1}
                      data-testid="photo-item-kcal100"
                    />
                    <NumberField
                      label={t('common:macros.protein')}
                      value={it.per100.protein_g}
                      onChange={(v) => update(it.key, { per100: { protein_g: v ?? 0 } })}
                      unit={t('common:units.g')}
                      decimals={1}
                    />
                    <NumberField
                      label={t('common:macros.carbs')}
                      value={it.per100.carbs_g}
                      onChange={(v) => update(it.key, { per100: { carbs_g: v ?? 0 } })}
                      unit={t('common:units.g')}
                      decimals={1}
                    />
                    <NumberField
                      label={t('common:macros.fat')}
                      value={it.per100.fat_g}
                      onChange={(v) => update(it.key, { per100: { fat_g: v ?? 0 } })}
                      unit={t('common:units.g')}
                      decimals={1}
                    />
                  </div>
                  {err && (
                    <p role="alert" className="text-sm text-danger">
                      {err}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>

          <Button variant="ghost" block icon={<IconPlus size={20} />} onClick={addManualItem} data-testid="photo-add-item">
            {t('photo.addItem')}
          </Button>

          <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
            <p className="text-sm text-muted">{t('photo.total')}</p>
            <p className="text-3xl font-bold tabular-nums" data-testid="photo-total-kcal">
              {formatKcal(totals.kcal)}
            </p>
            <MacroLine protein={totals.protein_g} carbs={totals.carbs_g} fat={totals.fat_g} className="text-muted" />
          </div>

          {addAll.isError && (
            <p role="alert" className="text-sm text-danger">
              {errorMessage(addAll.error)}
            </p>
          )}
          {submitted && items.length === 0 && (
            <p role="alert" className="text-sm text-danger">
              {t('photo.atLeastOne')}
            </p>
          )}
          <Button size="lg" block onClick={submit} loading={addAll.isPending} data-testid="photo-submit">
            {t('photo.submit', { into: toMealLabel(ctx.meal) })}
          </Button>
          <p className="text-sm text-muted">{t('photo.memoryNote')}</p>
          <ReplaceSheet
            open={replacing !== null}
            onClose={() => setReplacing(null)}
            onPick={(food) => {
              if (replacing !== null) update(replacing, { name: food.name, food_id: food.id, memory: null, per100: macrosOf(food) });
              setReplacing(null);
            }}
          />
        </>
      )}
    </div>
  );
}

/** « Remplacer par un aliment » : recherche dans le catalogue (sans IA) ; la correction sera mémorisée. */
function ReplaceSheet({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (food: Food) => void }) {
  const { t } = useTranslation('journal');
  return (
    <BottomSheet open={open} onClose={onClose} title={t('photo.replaceTitle')}>
      {open && <ReplaceSearch onPick={onPick} />}
    </BottomSheet>
  );
}

function ReplaceSearch({ onPick }: { onPick: (food: Food) => void }) {
  const { t } = useTranslation('journal');
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim(), 400);
  const search = useFoodSearch(q.length >= SEARCH_MIN_CHARS ? q : '');
  return (
    <div className="flex flex-col gap-3 pb-3">
      <Input
        type="search"
        autoFocus
        autoComplete="off"
        aria-label={t('search.label')}
        placeholder={t('search.placeholder')}
        value={text}
        onChange={(e) => setText(e.target.value)}
        data-testid="photo-replace-input"
      />
      {search.isFetching && <Spinner size={24} className="self-center text-accent" />}
      {search.data && (
        <ul className="-mx-3" aria-label={t('search.results')}>
          {search.data.items.slice(0, 15).map((f) => (
            <FoodRow key={f.id} food={f} onSelect={onPick} testId="photo-replace-result" />
          ))}
        </ul>
      )}
    </div>
  );
}
