import { useState } from 'react';
import type { Aisle, Appliance, KitchenSettings } from '@shared/types';
import { APPLIANCES } from '@shared/types';
import { useKitchen, useSaveKitchen } from '../../api/batch';
import { errorMessage } from '../../api/client';
import { Button, Card, ErrorState, PageHeader, PageSpinner, useToast } from '../../components';
import { IconArrowDown, IconArrowUp, IconCheck } from '../../components/icons';
import { aisleLabel, moveItem, normalizeAisleOrder, toggleIn } from '../../lib/batch';
import { cn } from '../../lib/cn';

/** `/profil/cuisine` : appareils disponibles et ordre des rayons (mémorisés pour le batch cooking). */
export function KitchenPage() {
  const kitchen = useKitchen();
  return (
    <>
      <PageHeader title="Ma cuisine" back />
      {kitchen.isPending ? (
        <PageSpinner />
      ) : kitchen.isError ? (
        <ErrorState error={kitchen.error} onRetry={() => void kitchen.refetch()} />
      ) : (
        <KitchenForm initial={kitchen.data} />
      )}
    </>
  );
}

function KitchenForm({ initial }: { initial: KitchenSettings }) {
  const toast = useToast();
  const save = useSaveKitchen();
  const [appliances, setAppliances] = useState<Appliance[]>(initial.appliances);
  const [order, setOrder] = useState<Aisle[]>(() => normalizeAisleOrder(initial.aisle_order));
  const [announce, setAnnounce] = useState('');

  const move = (index: number, delta: number) => {
    const next = moveItem(order, index, delta);
    setOrder(next);
    const a = order[index];
    if (a) setAnnounce(`${aisleLabel(a)} : position ${next.indexOf(a) + 1} sur ${next.length}`);
  };

  const onSave = () =>
    save.mutate(
      { appliances, aisle_order: order },
      {
        onSuccess: () => toast.show('Ma cuisine est enregistrée.', { variant: 'success' }),
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );

  return (
    <div className="flex flex-col gap-4 pb-4">
      <Card title="Mes appareils">
        <p className="mb-3 text-sm text-muted">Les recettes demandant un appareil que vous n’avez pas sont écartées.</p>
        <ul className="flex flex-col">
          {APPLIANCES.map((a) => {
            const checked = appliances.includes(a.key);
            return (
              <li key={a.key}>
                <label className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl px-1 active:bg-surface2">
                  <input
                    type="checkbox"
                    className="peer sr-only"
                    checked={checked}
                    onChange={() => setAppliances((l) => toggleIn(l, a.key))}
                    data-testid={`kitchen-appliance-${a.key}`}
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-accent',
                      checked ? 'border-accent-fill bg-accent-fill text-on-accent' : 'border-border',
                    )}
                  >
                    {checked && <IconCheck size={18} />}
                  </span>
                  <span className="flex-1 text-base">{a.label}</span>
                </label>
              </li>
            );
          })}
        </ul>
      </Card>

      <Card title="Ordre des rayons">
        <p className="mb-3 text-sm text-muted">
          La liste des courses suit l’ordre de votre magasin. Déplacez les rayons avec les flèches.
        </p>
        <ol className="flex flex-col divide-y divide-divider" data-testid="kitchen-aisles">
          {order.map((a, i) => (
            <li key={a} className="flex min-h-touch-lg items-center gap-2" data-testid="kitchen-aisle">
              <span className="w-6 text-end text-sm tabular-nums text-muted">{i + 1}</span>
              <span className="flex-1 font-medium">{aisleLabel(a)}</span>
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={`Monter « ${aisleLabel(a)} »`}
                data-testid={`kitchen-aisle-up-${a}`}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-xl bg-surface2 active:bg-border disabled:opacity-30"
              >
                <IconArrowUp size={22} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === order.length - 1}
                aria-label={`Descendre « ${aisleLabel(a)} »`}
                data-testid={`kitchen-aisle-down-${a}`}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-xl bg-surface2 active:bg-border disabled:opacity-30"
              >
                <IconArrowDown size={22} />
              </button>
            </li>
          ))}
        </ol>
        <p className="sr-only" aria-live="polite">
          {announce}
        </p>
      </Card>

      <div className="sticky z-10" style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}>
        <Button size="lg" block onClick={onSave} loading={save.isPending} data-testid="kitchen-save" className="shadow-lg shadow-black/40">
          Enregistrer
        </Button>
      </div>
    </div>
  );
}
