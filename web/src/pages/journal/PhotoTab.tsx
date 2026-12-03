import { useEffect, useRef, useState } from 'react';
import type { Macros, PhotoAnalysis, PhotoAnalysisItem } from '@shared/types';
import { useAddEntries } from '../../api/diary';
import { useAnalyzePhoto } from '../../api/foods';
import { errorMessage, isApiError } from '../../api/client';
import { Button, Input, NumberField, Spinner } from '../../components';
import { IconPlus, IconTrash } from '../../components/icons';
import { IconCamera, MacroLine } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { compressImage, ImageCompressionError } from '../../lib/image';
import { itemsTotals, per100Error, previewFor, quantityError, toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';
import { AiRemainingNote, type AiFeatureState } from '../../components/AiFeature';
import { aiQuotaErrorMessage } from '../../lib/ai';
import { queryKeys } from '../../api/hooks';
import { useQueryClient } from '@tanstack/react-query';

/** Message français pour une erreur d'analyse photo. */
export function photoErrorMessage(e: unknown): string {
  if (e instanceof ImageCompressionError) return e.message;
  if (isApiError(e)) {
    switch (e.code) {
      case 'AI_DISABLED':
        return 'L’assistant photo n’est pas disponible pour le moment. Utilisez la recherche ou la saisie manuelle.';
      case 'AI_UNRECOGNIZED':
        return 'Aucun aliment reconnu sur la photo. Réessayez avec une photo plus nette, prise plus près du plat.';
      case 'AI_QUOTA':
        return 'L’assistant photo fait une pause. Utilisez la recherche ou la saisie manuelle.';
      case 'NETWORK':
        return 'Pas de connexion réseau : l’analyse photo nécessite d’être en ligne.';
      case 'AI_ERROR':
        // Message précis du serveur (clé refusée, service indisponible, réponse invalide…).
        return e.message || 'L’analyse a échoué. Réessayez dans un instant.';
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
}

const CONFIDENCE: Record<PhotoAnalysisItem['confidence'], { label: string; cls: string }> = {
  high: { label: 'Confiance élevée', cls: 'border-accent/40 text-accent' },
  medium: { label: 'Confiance moyenne', cls: 'border-carbs/40 text-carbs' },
  low: { label: 'Confiance faible', cls: 'border-danger/40 text-danger' },
};

let nextKey = 1;

export function toEditable(analysis: PhotoAnalysis): EditableItem[] {
  return analysis.items.map((it) => ({
    key: nextKey++,
    name: it.name,
    quantity_g: it.quantity_g,
    per100: { ...it.per100 },
    confidence: it.confidence,
  }));
}

function itemError(it: EditableItem): string | null {
  if (!it.name.trim()) return 'Nom obligatoire.';
  return quantityError(it.quantity_g) ?? per100Error(it.per100);
}

type Phase = 'idle' | 'compressing' | 'analyzing' | 'result';

export function PhotoTab({ ctx, ai }: { ctx: AddContext; ai: AiFeatureState }) {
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
        onSuccess: (created) =>
          ctx.done(
            `${created.length} aliment${created.length > 1 ? 's' : ''} ajouté${created.length > 1 ? 's' : ''} ${toMealLabel(ctx.meal)}.`,
          ),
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
        aria-label="Photo du repas"
        data-testid="photo-input"
        onChange={(e) => void onFile(e.target.files?.[0])}
      />

      {previewUrl ? (
        <div className="relative overflow-hidden rounded-2xl bg-surface2">
          <img src={previewUrl} alt="Photo du repas" className={cn('max-h-72 w-full object-cover', busy && 'opacity-50')} />
          {busy && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center" role="status">
              <Spinner size={36} className="text-accent" />
              <p className="font-semibold">Analyse en cours…</p>
              <p className="px-6 text-sm text-muted">Cela prend généralement 10 à 30 secondes.</p>
            </div>
          )}
        </div>
      ) : busy ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center" role="status">
          <Spinner size={36} className="text-accent" />
          <p className="font-semibold">{phase === 'compressing' ? 'Préparation de la photo…' : 'Analyse en cours…'}</p>
        </div>
      ) : (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface2 text-accent">
            <IconCamera />
          </span>
          <p className="font-semibold">Photographiez votre assiette</p>
          <p className="text-sm text-muted">
            L’assistant (IA) estime les aliments et les quantités ; vous pourrez tout corriger avant l’ajout. La photo n’est
            pas conservée.
          </p>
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
          {previewUrl ? 'Changer de photo' : 'Prendre ou choisir une photo'}
        </Button>
      )}

      {phase === 'result' && analysis && (
        <>
          <div>
            <p className="mb-1 inline-flex items-center gap-1 rounded-md border border-border px-1.5 text-xs font-semibold text-muted">
              Estimation par IA — à vérifier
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
                      aria-label="Nom de l’aliment"
                      placeholder="Nom de l’aliment"
                      value={it.name}
                      onChange={(e) => update(it.key, { name: e.target.value })}
                      data-testid="photo-item-name"
                    />
                    <button
                      type="button"
                      onClick={() => setItems((cur) => cur.filter((x) => x.key !== it.key))}
                      aria-label={`Retirer ${it.name || 'cet aliment'}`}
                      data-testid="photo-item-remove"
                      className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted active:bg-surface2"
                    >
                      <IconTrash size={20} />
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    {it.confidence && (
                      <span className={cn('rounded-md border px-1.5 text-xs font-semibold', CONFIDENCE[it.confidence].cls)}>
                        {CONFIDENCE[it.confidence].label}
                      </span>
                    )}
                    <span className="ms-auto text-sm tabular-nums" data-testid="photo-item-kcal">
                      {p ? formatKcal(p.kcal) : '–'}
                    </span>
                  </div>
                  <NumberField
                    label="Quantité"
                    value={it.quantity_g}
                    onChange={(v) => update(it.key, { quantity_g: v })}
                    unit="g"
                    decimals={1}
                    data-testid="photo-item-qty"
                  />
                  <p className="-mb-1 text-sm font-semibold text-muted">Valeurs pour 100 g</p>
                  <div className="grid grid-cols-2 gap-2">
                    <NumberField
                      label="Énergie"
                      value={it.per100.kcal}
                      onChange={(v) => update(it.key, { per100: { kcal: v ?? 0 } })}
                      unit="kcal"
                      decimals={1}
                      data-testid="photo-item-kcal100"
                    />
                    <NumberField
                      label="Protéines"
                      value={it.per100.protein_g}
                      onChange={(v) => update(it.key, { per100: { protein_g: v ?? 0 } })}
                      unit="g"
                      decimals={1}
                    />
                    <NumberField
                      label="Glucides"
                      value={it.per100.carbs_g}
                      onChange={(v) => update(it.key, { per100: { carbs_g: v ?? 0 } })}
                      unit="g"
                      decimals={1}
                    />
                    <NumberField
                      label="Lipides"
                      value={it.per100.fat_g}
                      onChange={(v) => update(it.key, { per100: { fat_g: v ?? 0 } })}
                      unit="g"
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
            Ajouter un aliment
          </Button>

          <div className="rounded-xl bg-surface2 p-4" aria-live="polite">
            <p className="text-sm text-muted">Total</p>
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
              Ajoutez au moins un aliment.
            </p>
          )}
          <Button size="lg" block onClick={submit} loading={addAll.isPending} data-testid="photo-submit">
            Tout ajouter {toMealLabel(ctx.meal)}
          </Button>
        </>
      )}
    </div>
  );
}
