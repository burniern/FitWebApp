import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MealFavorite } from '@shared/types';
import { mealLabel as mealName } from '../../lib/meals';
import { scaleMacros, sumMacros } from '@shared/nutrition';
import { errorMessage } from '../../api/client';
import { useDeleteMealFavorite, useMealFavorites, useUpdateMealFavorite } from '../../api/diary';
import {
  BottomSheet,
  Button,
  ConfirmSheet,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Spinner,
  UnitInput,
  useToast,
  useWideLayout,
} from '../../components';
import { IconChevronRight, IconJournal, IconTrash } from '../../components/icons';
import { formatKcal, formatMass } from '../../lib/format';
import { MAX_QUANTITY_G } from '../../lib/nutrition';

const mealLabel = (m: MealFavorite['meal']) => (m ? mealName(m) : null);

/** `/profil/favoris` : repas favoris (renommer, ajuster les quantités, supprimer). */
export function MealFavoritesPage() {
  const { t } = useTranslation('journal');
  useWideLayout();
  const favorites = useMealFavorites();
  const [editing, setEditing] = useState<MealFavorite | null>(null);

  return (
    <>
      <PageHeader title={t('mealFavorites.title')} back />
      {favorites.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : favorites.isError ? (
        <ErrorState error={favorites.error} onRetry={() => void favorites.refetch()} />
      ) : favorites.data.length === 0 ? (
        <EmptyState
          icon={<IconJournal />}
          title={t('mealFavorites.emptyTitle')}
          description={t('mealFavorites.emptyText')}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {favorites.data.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => setEditing(f)}
                data-testid="favorite-item"
                className="flex min-h-[64px] w-full items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 text-start hover:bg-surface2 active:bg-surface2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium">{f.name}</span>
                  <span className="block text-sm text-muted">
                    {[mealLabel(f.meal), t('mealFavorites.items', { count: f.items.length })]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="shrink-0 font-semibold tabular-nums">{formatKcal(f.totals.kcal)}</span>
                <IconChevronRight size={20} className="shrink-0 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <FavoriteSheet favorite={editing} onClose={() => setEditing(null)} />
    </>
  );
}

interface Row {
  index: number;
  qty: number | null;
}

function FavoriteSheet({ favorite, onClose }: { favorite: MealFavorite | null; onClose: () => void }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const update = useUpdateMealFavorite();
  const del = useDeleteMealFavorite();
  const [name, setName] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    if (!favorite) return;
    setName(favorite.name);
    setRows(favorite.items.map((it, index) => ({ index, qty: it.quantity_g })));
    setError(null);
  }, [favorite]);

  const kcal = useMemo(() => {
    if (!favorite) return 0;
    return sumMacros(
      rows.map((r) => scaleMacros(favorite.items[r.index]!.per100, r.qty && r.qty > 0 ? r.qty : 0)),
    ).kcal;
  }, [favorite, rows]);

  const submit = () => {
    if (!favorite) return;
    if (!name.trim()) return setError(t('mealFavorites.errors.name'));
    if (rows.length === 0) return setError(t('mealFavorites.errors.empty'));
    if (rows.some((r) => r.qty === null || !(r.qty > 0) || r.qty > MAX_QUANTITY_G))
      return setError(t('mealFavorites.errors.qty', { max: formatMass(MAX_QUANTITY_G, 0) }));
    setError(null);
    update.mutate(
      {
        id: favorite.id,
        input: {
          name: name.trim(),
          meal: favorite.meal,
          items: rows.map((r) => ({ ...favorite.items[r.index]!, quantity_g: Math.round(r.qty! * 100) / 100 })),
        },
      },
      {
        onSuccess: () => {
          toast.show(t('mealFavorites.saved'), { variant: 'success' });
          onClose();
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  return (
    <>
      <BottomSheet
        open={favorite !== null && !confirm}
        onClose={onClose}
        title={t('mealFavorites.edit')}
        footer={
          <div className="flex gap-3 pb-3">
            <Button variant="danger" size="icon" aria-label={t('mealFavorites.delete')} onClick={() => setConfirm(true)}>
              <IconTrash size={22} />
            </Button>
            <Button block loading={update.isPending} onClick={submit} data-testid="favorite-save">
              {t('mealFavorites.save')}
            </Button>
          </div>
        }
      >
        {favorite && (
          <div className="flex flex-col gap-4">
            <Input label={t('mealFavorites.name')} value={name} onChange={(e) => setName(e.target.value)} maxLength={200} data-testid="favorite-name" />
            <ul className="flex flex-col gap-3">
              {rows.map((r) => {
                const item = favorite.items[r.index]!;
                return (
                  <li key={r.index} className="flex items-end gap-2">
                    <UnitInput
                      quantity="mass"
                      className="flex-1"
                      label={item.name}
                      value={r.qty}
                      onChange={(v) => setRows((rs) => rs.map((x) => (x.index === r.index ? { ...x, qty: v } : x)))}
                      data-testid="favorite-item-qty"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('mealFavorites.remove', { name: item.name })}
                      onClick={() => setRows((rs) => rs.filter((x) => x.index !== r.index))}
                    >
                      <IconTrash size={20} className="text-muted" />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-muted">
              {t('mealFavorites.total')} <span className="font-semibold tabular-nums text-text">{formatKcal(kcal)}</span>
            </p>
            {error && (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            )}
          </div>
        )}
      </BottomSheet>
      <ConfirmSheet
        open={confirm}
        title={t('mealFavorites.confirmTitle')}
        message={favorite ? t('mealFavorites.confirmText', { name: favorite.name }) : undefined}
        loading={del.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          favorite &&
          del.mutate(favorite.id, {
            onSuccess: () => {
              toast.show(t('mealFavorites.deleted'), { variant: 'success' });
              setConfirm(false);
              onClose();
            },
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          })
        }
      />
    </>
  );
}
