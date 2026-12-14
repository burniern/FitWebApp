import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { SHOPPING_LABEL_MAX } from '@shared/shopping';
import type { ShoppingListItem, ShoppingUnit } from '@shared/types';
import { api, errorMessage } from '../../api/client';
import { useBatchPlans } from '../../api/batch';
import { useRecipes } from '../../api/recipes';
import {
  useAddRecipeToShopping,
  useAddShoppingItem,
  useClearShopping,
  useDeleteShoppingItem,
  useShopping,
  useUpdateShoppingItem,
} from '../../api/social';
import { Button, Card, ConfirmSheet, ErrorState, Input, PageHeader, useToast } from '../../components';
import { IconPlus, IconTrash } from '../../components/icons';
import { formatNumber, formatQuantity } from '../../lib/format';
import { usePreferences } from '../../lib/preferences';
import { Loading } from './ui';
import type { BatchPlan } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { socialKeys } from '../../api/social';

const UNITS: ReadonlyArray<ShoppingUnit | ''> = ['', 'g', 'kg', 'ml', 'l', 'piece'];

/** « 500 g », « 1,2 kg », « 3 pièces » : métrique, ou impérial selon la préférence (stockage métrique). */
export function useShoppingQuantity() {
  const { t } = useTranslation('social');
  const metric = usePreferences().unit_system === 'metric';
  return (item: Pick<ShoppingListItem, 'quantity' | 'unit'>): string | null => {
    if (item.quantity === null) return null;
    switch (item.unit) {
      case 'g':
        return formatQuantity('mass', item.quantity, 0);
      case 'kg':
        return formatQuantity('weight', item.quantity, 2);
      case 'ml':
        return formatQuantity('volume', item.quantity);
      case 'l':
        return metric ? `${formatNumber(item.quantity, 2)}\u00a0l` : formatQuantity('volume', item.quantity * 1000);
      case 'piece':
        return t('shopping.pieces', { count: item.quantity, value: formatNumber(item.quantity, 1) });
      default:
        return formatNumber(item.quantity, 1);
    }
  };
}

/** Unité de la liste du batch cooking → unité de la liste de courses. */
function batchUnit(u: string | null): ShoppingUnit | null {
  if (u === 'g' || u === 'kg' || u === 'ml' || u === 'l') return u;
  if (u && /^pi[eè]ce/.test(u)) return 'piece';
  return null;
}

/**
 * Liste de courses imprimable en grands caractères : saisie manuelle, ingrédients d'une recette personnelle,
 * ou liste du dernier plan de batch cooking. L'impression masque la navigation et agrandit le texte.
 */
export function ShoppingListPage() {
  const { t } = useTranslation('social');
  const list = useShopping();
  const update = useUpdateShoppingItem();
  const del = useDeleteShoppingItem();
  const clear = useClearShopping();
  const qty = useShoppingQuantity();
  const [confirmClear, setConfirmClear] = useState(false);
  const items = list.data ?? [];
  const checked = items.filter((i) => i.checked).length;

  return (
    <>
      <div className="print:hidden">
        <PageHeader title={t('shopping.title')} subtitle={t('shopping.subtitle')} back />
      </div>
      <div className="flex flex-col gap-4 pb-6" data-testid="shopping-page">
        <div className="print:hidden">
          <AddItemCard />
        </div>
        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <section className="shopping-print" aria-labelledby="shopping-list-title">
            <h2 id="shopping-list-title" className="mb-2 px-1 text-xl font-bold print:text-4xl">
              {t('shopping.listTitle')}
            </h2>
            {items.length === 0 ? (
              <p className="rounded-2xl border border-divider bg-surface px-4 py-6 text-center text-muted">{t('shopping.empty')}</p>
            ) : (
              <ul className="divide-y divide-divider rounded-2xl border border-divider bg-surface print:divide-black print:border-0" data-testid="shopping-items">
                {items.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-3 py-1 print:py-3" data-testid={`shopping-item-${i.label}`}>
                    <label className="flex min-h-touch min-w-0 flex-1 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        className="h-7 w-7 shrink-0 accent-accent print:h-8 print:w-8"
                        checked={i.checked}
                        onChange={(e) => update.mutate({ id: i.id, update: { checked: e.target.checked } })}
                      />
                      <span className={i.checked ? 'text-lg text-muted line-through print:text-3xl' : 'text-lg print:text-3xl'}>
                        <span className="break-words font-medium">{i.label}</span>
                        {qty(i) && <span className="ms-2 tabular-nums text-muted print:text-black">{qty(i)}</span>}
                      </span>
                    </label>
                    <Button variant="ghost" size="icon" aria-label={t('shopping.remove', { label: i.label })} onClick={() => del.mutate(i.id)} className="print:hidden">
                      <IconTrash size={20} />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {items.length > 0 && (
          <div className="flex flex-col gap-3 print:hidden sm:flex-row">
            <Button block size="lg" onClick={() => window.print()} data-testid="shopping-print">
              {t('shopping.print')}
            </Button>
            {checked > 0 && (
              <Button block variant="secondary" onClick={() => clear.mutate(true)} data-testid="shopping-clear-checked">
                {t('shopping.clearChecked', { count: checked })}
              </Button>
            )}
            <Button block variant="ghost" onClick={() => setConfirmClear(true)}>
              {t('shopping.clearAll')}
            </Button>
          </div>
        )}
        <div className="print:hidden">
          <ImportCard />
        </div>
      </div>
      <ConfirmSheet
        open={confirmClear}
        title={t('shopping.clearAllTitle')}
        confirmLabel={t('shopping.clearAll')}
        loading={clear.isPending}
        onClose={() => setConfirmClear(false)}
        onConfirm={() => clear.mutate(false, { onSettled: () => setConfirmClear(false) })}
      />
    </>
  );
}

function AddItemCard() {
  const { t } = useTranslation('social');
  const add = useAddShoppingItem();
  const [label, setLabel] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState<ShoppingUnit | ''>('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    const q = quantity.trim() ? Number(quantity.replace(',', '.')) : null;
    setError(null);
    add.mutate(
      { label: label.trim(), quantity: q !== null && Number.isFinite(q) && q > 0 ? q : null, unit: q !== null && unit ? unit : null },
      {
        onSuccess: () => {
          setLabel('');
          setQuantity('');
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };
  return (
    <Card title={t('shopping.add')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Input label={t('shopping.label')} value={label} maxLength={SHOPPING_LABEL_MAX} onChange={(e) => setLabel(e.target.value)} error={error} data-testid="shopping-label" />
        <div className="grid grid-cols-2 gap-3">
          <Input label={t('shopping.quantity')} inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value.replace(/[^\d.,]/g, ''))} data-testid="shopping-quantity" />
          <div className="flex flex-col gap-1.5">
            <label htmlFor="shopping-unit" className="text-sm font-medium text-muted">
              {t('shopping.unit')}
            </label>
            <select
              id="shopping-unit"
              className="min-h-touch rounded-xl border border-border bg-surface2 px-3 text-base"
              value={unit}
              onChange={(e) => setUnit(e.target.value as ShoppingUnit | '')}
              data-testid="shopping-unit"
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {t(`shopping.units.${u || 'none'}`)}
                </option>
              ))}
            </select>
          </div>
        </div>
        <Button type="submit" icon={<IconPlus size={20} />} disabled={!label.trim()} loading={add.isPending} data-testid="shopping-add">
          {t('shopping.addAction')}
        </Button>
      </form>
    </Card>
  );
}

/** Ajout depuis une recette personnelle ou depuis la liste du dernier plan de batch cooking. */
function ImportCard() {
  const { t } = useTranslation('social');
  const toast = useToast();
  const qc = useQueryClient();
  const recipes = useRecipes();
  const plans = useBatchPlans();
  const fromRecipe = useAddRecipeToShopping();
  const [recipeId, setRecipeId] = useState<number | ''>('');
  const [servings, setServings] = useState('');
  const [importing, setImporting] = useState(false);
  const lastPlan = (plans.data ?? []).find((p) => p.status === 'done');

  const importPlan = async () => {
    if (!lastPlan) return;
    setImporting(true);
    try {
      const plan = await api<BatchPlan>('GET', `/api/batch/plans/${lastPlan.id}`);
      for (const item of plan.shopping.filter((s) => !s.checked)) {
        const unit = batchUnit(item.unit);
        await api('POST', '/api/shopping/items', { label: item.label.slice(0, SHOPPING_LABEL_MAX), quantity: unit ? item.quantity : null, unit });
      }
      toast.show(t('shopping.imported'), { variant: 'success' });
    } catch (e) {
      toast.show(errorMessage(e), { variant: 'error' });
    } finally {
      setImporting(false);
      void qc.invalidateQueries({ queryKey: socialKeys.shopping });
    }
  };

  return (
    <Card title={t('shopping.import')}>
      <div className="flex flex-col gap-3">
        {(recipes.data ?? []).length === 0 ? (
          <p className="text-muted">{t('shopping.noRecipe')}</p>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (recipeId === '') return;
              const s = Number(servings);
              fromRecipe.mutate(
                { recipe_id: recipeId, ...(s > 0 ? { servings: s } : {}) },
                {
                  onSuccess: () => toast.show(t('shopping.imported'), { variant: 'success' }),
                  onError: (err) => toast.show(errorMessage(err), { variant: 'error' }),
                },
              );
            }}
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor="shopping-recipe" className="text-sm font-medium text-muted">
                {t('shopping.recipe')}
              </label>
              <select
                id="shopping-recipe"
                className="min-h-touch rounded-xl border border-border bg-surface2 px-3 text-base"
                value={recipeId}
                onChange={(e) => setRecipeId(e.target.value ? Number(e.target.value) : '')}
                data-testid="shopping-recipe"
              >
                <option value="">{t('shopping.chooseRecipe')}</option>
                {recipes.data?.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <Input label={t('shopping.servings')} inputMode="numeric" value={servings} onChange={(e) => setServings(e.target.value.replace(/[^\d]/g, ''))} />
            <Button type="submit" variant="secondary" disabled={recipeId === ''} loading={fromRecipe.isPending} data-testid="shopping-add-recipe">
              {t('shopping.addRecipe')}
            </Button>
          </form>
        )}
        {lastPlan && (
          <Button variant="secondary" loading={importing} onClick={() => void importPlan()} data-testid="shopping-import-batch">
            {t('shopping.importBatch')}
          </Button>
        )}
      </div>
    </Card>
  );
}
