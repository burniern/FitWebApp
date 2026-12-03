import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Aisle, Appliance, KitchenSettings } from '@shared/types';
import { useKitchen, useSaveKitchen } from '../../api/batch';
import { errorMessage } from '../../api/client';
import { Button, Card, ErrorState, PageHeader, PageSpinner, useToast, useWideLayout } from '../../components';
import { IconArrowDown, IconArrowUp, IconCheck } from '../../components/icons';
import { aisleLabel, APPLIANCE_OPTIONS, moveItem, normalizeAisleOrder, toggleIn } from '../../lib/batch';
import { cn } from '../../lib/cn';

/** `/profil/cuisine` : appareils disponibles et ordre des rayons (mémorisés pour le batch cooking). */
export function KitchenPage() {
  const { t } = useTranslation('batch');
  const kitchen = useKitchen();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('kitchen.title')} back />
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
  const { t } = useTranslation(['batch', 'common']);
  const toast = useToast();
  const save = useSaveKitchen();
  const [appliances, setAppliances] = useState<Appliance[]>(initial.appliances);
  const [order, setOrder] = useState<Aisle[]>(() => normalizeAisleOrder(initial.aisle_order));
  const [announce, setAnnounce] = useState('');

  const move = (index: number, delta: number) => {
    const next = moveItem(order, index, delta);
    setOrder(next);
    const a = order[index];
    if (a) setAnnounce(t('kitchen.position', { aisle: aisleLabel(a), pos: next.indexOf(a) + 1, total: next.length }));
  };

  const onSave = () =>
    save.mutate(
      { appliances, aisle_order: order },
      {
        onSuccess: () => toast.show(t('kitchen.saved'), { variant: 'success' }),
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );

  return (
    <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
      <Card title={t('kitchen.appliances')}>
        <p className="mb-3 text-sm text-muted">{t('kitchen.appliancesHint')}</p>
        <ul className="flex flex-col">
          {APPLIANCE_OPTIONS.map((a) => {
            const checked = appliances.includes(a.key);
            return (
              <li key={a.key}>
                <label className="flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl px-1 hover:bg-surface2 active:bg-surface2">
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

      <Card title={t('kitchen.aisles')}>
        <p className="mb-3 text-sm text-muted">{t('kitchen.aislesHint')}</p>
        <ol className="flex flex-col divide-y divide-divider" data-testid="kitchen-aisles">
          {order.map((a, i) => (
            <li key={a} className="flex min-h-touch-lg items-center gap-2" data-testid="kitchen-aisle">
              <span className="w-6 text-end text-sm tabular-nums text-muted">{i + 1}</span>
              <span className="flex-1 font-medium">{aisleLabel(a)}</span>
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={t('kitchen.up', { aisle: aisleLabel(a) })}
                data-testid={`kitchen-aisle-up-${a}`}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-xl bg-surface2 active:bg-border disabled:opacity-30"
              >
                <IconArrowUp size={22} />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={i === order.length - 1}
                aria-label={t('kitchen.down', { aisle: aisleLabel(a) })}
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

      <div className="sticky z-10 lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-md" style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)' }}>
        <Button size="lg" block onClick={onSave} loading={save.isPending} data-testid="kitchen-save" className="shadow-lg shadow-black/40">
          {t('common:actions.save')}
        </Button>
      </div>
    </div>
  );
}
