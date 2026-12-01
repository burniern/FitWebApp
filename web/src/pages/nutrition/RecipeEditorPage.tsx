import { useId, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { Food, MealItem, Recipe, RecipeInput } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useDeleteRecipe, useRecipe, useSaveRecipe } from '../../api/recipes';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, NumberField, PageHeader, Spinner, useToast } from '../../components';
import { IconTrash } from '../../components/icons';
import { formatNumber } from '../../lib/format';
import { IngredientSearch } from './IngredientSearch';
import { recipeTotals, itemFromFood } from './recipeMath';

/** `/profil/recettes/nouvelle` (création) et `/profil/recettes/:id` (modification). */
export function RecipeEditorPage() {
  const { id: idParam } = useParams();
  const id = idParam && /^\d+$/.test(idParam) ? Number(idParam) : null;
  const isNew = idParam === undefined || idParam === 'nouvelle';
  const recipe = useRecipe(isNew ? null : id);

  if (!isNew && id === null) {
    return (
      <>
        <PageHeader title="Recette" back />
        <EmptyState title="Recette introuvable" />
      </>
    );
  }
  if (!isNew) {
    if (recipe.isPending) {
      return (
        <>
          <PageHeader title="Recette" back />
          <div className="flex justify-center py-16 text-accent">
            <Spinner size={32} />
          </div>
        </>
      );
    }
    if (recipe.isError) {
      return (
        <>
          <PageHeader title="Recette" back />
          <ErrorState error={recipe.error} onRetry={() => void recipe.refetch()} />
        </>
      );
    }
  }
  return <RecipeEditor key={recipe.data?.id ?? 'new'} initial={isNew ? null : (recipe.data ?? null)} />;
}

interface Row {
  key: number;
  item: MealItem;
  qty: number | null;
}

interface Errors {
  name?: string;
  servings?: string;
  items?: string;
  qty?: Record<number, string>;
}

function RecipeEditor({ initial }: { initial: Recipe | null }) {
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSaveRecipe();
  const del = useDeleteRecipe();
  const notesId = useId();
  const nextKey = useRef(1);
  const [name, setName] = useState(initial?.name ?? '');
  const [servings, setServings] = useState<number | null>(initial?.servings ?? 1);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [rows, setRows] = useState<Row[]>(() =>
    (initial?.items ?? []).map((item) => ({ key: nextKey.current++, item, qty: item.quantity_g })),
  );
  const [errors, setErrors] = useState<Errors>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const totals = useMemo(
    () => recipeTotals(rows.map((r) => ({ quantity_g: r.qty ?? 0, per100: r.item.per100 })), servings ?? 1),
    [rows, servings],
  );

  const addFood = (food: Food) => {
    const item = itemFromFood(food);
    setRows((rs) => [...rs, { key: nextKey.current++, item, qty: item.quantity_g }]);
    setErrors((e) => ({ ...e, items: undefined }));
  };

  const submit = () => {
    const e: Errors = {};
    if (!name.trim()) e.name = 'Indiquez un nom.';
    if (servings === null || !(servings > 0)) e.servings = 'Le nombre de portions doit être supérieur à 0.';
    else if (servings > 100) e.servings = 'Nombre de portions : maximum 100.';
    if (rows.length === 0) e.items = 'Ajoutez au moins un ingrédient.';
    const qty: Record<number, string> = {};
    for (const r of rows) {
      if (r.qty === null || !(r.qty > 0)) qty[r.key] = 'Quantité supérieure à 0 g requise.';
      else if (r.qty > 5000) qty[r.key] = 'Maximum 5000 g.';
    }
    if (Object.keys(qty).length > 0) e.qty = qty;
    setErrors(e);
    if (e.name || e.servings || e.items || e.qty) return;
    const input: RecipeInput = {
      name: name.trim(),
      servings: servings!,
      notes: notes.trim() || null,
      items: rows.map((r) => ({ ...r.item, quantity_g: r.qty! })),
    };
    save.mutate(
      { id: initial?.id ?? null, input },
      {
        onSuccess: () => {
          toast.show('Recette enregistrée.', { variant: 'success' });
          navigate('/profil/recettes', { replace: true });
        },
        onError: (err) => toast.show(errorMessage(err), { variant: 'error' }),
      },
    );
  };

  return (
    <>
      <PageHeader
        title={initial ? 'Modifier la recette' : 'Nouvelle recette'}
        back
        action={
          initial && (
            <Button variant="ghost" size="icon" aria-label="Supprimer la recette" onClick={() => setConfirmDelete(true)}>
              <IconTrash size={22} className="text-danger" />
            </Button>
          )
        }
      />
      <div className="flex flex-col gap-4">
        <Card>
          <div className="flex flex-col gap-4">
            <Input
              label="Nom"
              value={name}
              onChange={(ev) => setName(ev.target.value)}
              maxLength={200}
              autoComplete="off"
              enterKeyHint="next"
              error={errors.name}
              data-testid="recipe-name"
            />
            <NumberField
              label="Nombre de portions"
              value={servings}
              onChange={setServings}
              decimals={1}
              unit="portions"
              error={errors.servings}
              data-testid="recipe-servings"
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor={notesId} className="text-sm font-medium text-muted">
                Notes (facultatif)
              </label>
              <textarea
                id={notesId}
                value={notes}
                onChange={(ev) => setNotes(ev.target.value)}
                maxLength={2000}
                rows={3}
                className="rounded-xl border border-border bg-surface2 px-4 py-3 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
                placeholder="Préparation, cuisson…"
                data-testid="recipe-notes"
              />
            </div>
          </div>
        </Card>

        <Card title={`Ingrédients (${rows.length})`}>
          <div className="flex flex-col gap-4">
            {rows.length > 0 && (
              <ul className="flex flex-col divide-y divide-border/60" data-testid="recipe-ingredients">
                {rows.map((r) => (
                  <li key={r.key} className="flex items-start gap-2 py-3 first:pt-0">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{r.item.name}</p>
                      <p className="mb-2 text-xs tabular-nums text-muted">
                        {formatNumber(((r.qty ?? 0) * r.item.per100.kcal) / 100, 0)} kcal
                      </p>
                      <NumberField
                        aria-label={`Quantité de ${r.item.name}`}
                        value={r.qty}
                        onChange={(v) => setRows((rs) => rs.map((x) => (x.key === r.key ? { ...x, qty: v } : x)))}
                        decimals={1}
                        unit="g"
                        error={errors.qty?.[r.key]}
                        data-testid="recipe-ingredient-qty"
                      />
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Retirer ${r.item.name}`}
                      onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}
                      className="mt-6"
                    >
                      <IconTrash size={20} className="text-muted" />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {errors.items && (
              <p role="alert" className="text-sm text-danger">
                {errors.items}
              </p>
            )}
            <IngredientSearch onPick={addFood} />
          </div>
        </Card>

        <Card title="Valeurs nutritionnelles">
          <RecipeTotalsTable totals={totals} />
        </Card>

        <Button
          size="lg"
          block
          loading={save.isPending}
          onClick={submit}
          data-testid="recipe-save"
          className="sticky z-10 shadow-lg shadow-black/40"
          style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}
        >
          Enregistrer
        </Button>
      </div>
      <ConfirmSheet
        open={confirmDelete}
        title="Supprimer la recette ?"
        message="Les entrées déjà ajoutées au journal sont conservées."
        loading={del.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          initial &&
          del.mutate(initial.id, {
            onSuccess: () => {
              toast.show('Recette supprimée.', { variant: 'success' });
              navigate('/profil/recettes', { replace: true });
            },
            onError: (err) => toast.show(errorMessage(err), { variant: 'error' }),
          })
        }
      />
    </>
  );
}

function RecipeTotalsTable({ totals }: { totals: ReturnType<typeof recipeTotals> }) {
  const rows: Array<{ label: string; key: 'kcal' | 'protein_g' | 'carbs_g' | 'fat_g'; unit: string; color?: string }> = [
    { label: 'Énergie', key: 'kcal', unit: 'kcal' },
    { label: 'Protéines', key: 'protein_g', unit: 'g', color: 'text-protein' },
    { label: 'Glucides', key: 'carbs_g', unit: 'g', color: 'text-carbs' },
    { label: 'Lipides', key: 'fat_g', unit: 'g', color: 'text-fat' },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted">
        Poids total : <span className="font-semibold tabular-nums text-text" data-testid="recipe-total-g">{formatNumber(totals.total_g, 0)} g</span>
        {' · '}1 portion ≈{' '}
        <span className="font-semibold tabular-nums text-text">{formatNumber(totals.per_serving.quantity_g, 0)} g</span>
      </p>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-left text-muted">
            <th className="py-1 font-medium" scope="col">
              <span className="sr-only">Nutriment</span>
            </th>
            <th className="py-1 text-right font-medium" scope="col">
              Par portion
            </th>
            <th className="py-1 text-right font-medium" scope="col">
              Pour 100 g
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-t border-border/60">
              <th scope="row" className={`py-2 text-left font-medium ${r.color ?? ''}`}>
                {r.label}
              </th>
              <td className="py-2 text-right font-semibold" data-testid={`recipe-serving-${r.key}`}>
                {formatNumber(totals.per_serving[r.key], r.key === 'kcal' ? 0 : 1)} {r.unit}
              </td>
              <td className="py-2 text-right text-muted" data-testid={`recipe-per100-${r.key}`}>
                {formatNumber(totals.per100[r.key], r.key === 'kcal' ? 0 : 1)} {r.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
