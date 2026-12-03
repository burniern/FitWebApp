import { useEffect, useMemo, useState } from 'react';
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
  NumberField,
  PageHeader,
  Spinner,
  useToast,
} from '../../components';
import { IconChevronRight, IconJournal, IconTrash } from '../../components/icons';
import { formatNumber } from '../../lib/format';

const mealLabel = (m: MealFavorite['meal']) => (m ? mealName(m) : null);

/** `/profil/favoris` : repas favoris (renommer, ajuster les quantités, supprimer). */
export function MealFavoritesPage() {
  const favorites = useMealFavorites();
  const [editing, setEditing] = useState<MealFavorite | null>(null);

  return (
    <>
      <PageHeader title="Mes repas favoris" back />
      {favorites.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : favorites.isError ? (
        <ErrorState error={favorites.error} onRetry={() => void favorites.refetch()} />
      ) : favorites.data.length === 0 ? (
        <EmptyState
          icon={<IconJournal />}
          title="Aucun repas favori"
          description="Depuis le journal, enregistrez un repas complet en favori pour le rajouter en un tap."
        />
      ) : (
        <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
          {favorites.data.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                onClick={() => setEditing(f)}
                data-testid="favorite-item"
                className="flex min-h-[64px] w-full items-center gap-3 px-4 py-3 text-start active:bg-surface2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{f.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {[mealLabel(f.meal), `${f.items.length} aliment${f.items.length > 1 ? 's' : ''}`]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="font-semibold tabular-nums">{formatNumber(f.totals.kcal, 0)} kcal</span>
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
    if (!name.trim()) return setError('Indiquez un nom.');
    if (rows.length === 0) return setError('Gardez au moins un aliment (ou supprimez le favori).');
    if (rows.some((r) => r.qty === null || !(r.qty > 0) || r.qty > 5000))
      return setError('Chaque quantité doit être comprise entre 0 et 5000 g.');
    setError(null);
    update.mutate(
      {
        id: favorite.id,
        input: {
          name: name.trim(),
          meal: favorite.meal,
          items: rows.map((r) => ({ ...favorite.items[r.index]!, quantity_g: r.qty! })),
        },
      },
      {
        onSuccess: () => {
          toast.show('Repas favori enregistré.', { variant: 'success' });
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
        title="Modifier le repas favori"
        footer={
          <div className="flex gap-3 pb-3">
            <Button variant="danger" size="icon" aria-label="Supprimer le repas favori" onClick={() => setConfirm(true)}>
              <IconTrash size={22} />
            </Button>
            <Button block loading={update.isPending} onClick={submit} data-testid="favorite-save">
              Enregistrer
            </Button>
          </div>
        }
      >
        {favorite && (
          <div className="flex flex-col gap-4">
            <Input label="Nom" value={name} onChange={(e) => setName(e.target.value)} maxLength={200} data-testid="favorite-name" />
            <ul className="flex flex-col gap-3">
              {rows.map((r) => {
                const item = favorite.items[r.index]!;
                return (
                  <li key={r.index} className="flex items-end gap-2">
                    <NumberField
                      className="flex-1"
                      label={item.name}
                      value={r.qty}
                      onChange={(v) => setRows((rs) => rs.map((x) => (x.index === r.index ? { ...x, qty: v } : x)))}
                      decimals={1}
                      unit="g"
                      data-testid="favorite-item-qty"
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Retirer ${item.name}`}
                      onClick={() => setRows((rs) => rs.filter((x) => x.index !== r.index))}
                    >
                      <IconTrash size={20} className="text-muted" />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <p className="text-sm text-muted">
              Total : <span className="font-semibold tabular-nums text-text">{formatNumber(kcal, 0)} kcal</span>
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
        title="Supprimer ce repas favori ?"
        message={favorite ? `« ${favorite.name} » sera supprimé. Votre journal n’est pas modifié.` : undefined}
        loading={del.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() =>
          favorite &&
          del.mutate(favorite.id, {
            onSuccess: () => {
              toast.show('Repas favori supprimé.', { variant: 'success' });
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
