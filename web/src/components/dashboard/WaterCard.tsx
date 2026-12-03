import type { ISODate } from '@shared/types';
import { errorMessage } from '../../api/client';
import { useAddWater, useDeleteWater } from '../../api/diary';
import { useTranslation } from 'react-i18next';
import { formatQuantity, formatQuantityValue } from '../../lib/format';
import { displayUnit } from '../../lib/units';
import { Button } from '../Button';
import { Card } from '../Card';
import { useToast } from '../Toast';

interface WaterCardProps {
  date: ISODate;
  totalMl: number;
  targetMl: number | null;
}

const GLASS_ML = 250;

function Drop({ fill }: { fill: number }) {
  // fill ∈ [0, 1] : proportion remplie de la goutte (dégradé vertical).
  const id = `drop-${Math.round(fill * 100)}`;
  return (
    <svg width="22" height="28" viewBox="0 0 22 28" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="1" x2="0" y2="0">
          <stop offset={fill} stopColor="currentColor" />
          <stop offset={fill} stopColor="currentColor" stopOpacity="0.15" />
        </linearGradient>
      </defs>
      <path d="M11 1.5C11 1.5 2 12 2 18a9 9 0 0 0 18 0C20 12 11 1.5 11 1.5Z" fill={`url(#${id})`} stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Carte Eau : total / objectif, jauge en gouttes (1 goutte = 250 ml), ajout rapide en un tap avec « Annuler ». */
export function WaterCard({ date, totalMl, targetMl }: WaterCardProps) {
  const { t } = useTranslation(['today', 'common']);
  const toast = useToast();
  const add = useAddWater();
  const remove = useDeleteWater();
  const target = targetMl && targetMl > 0 ? targetMl : null;
  const glasses = Math.min(12, Math.max(1, Math.ceil((target ?? 2000) / GLASS_ML)));

  const addMl = (ml: number) => {
    add.mutate(
      { date, ml },
      {
        onSuccess: (entry) => {
          toast.show(t('water.added', { amount: formatQuantity('volume', ml) }), {
            variant: 'success',
            duration: 5000,
            action: {
              label: t('common:actions.undo'),
              onClick: () =>
                remove.mutate(
                  { id: entry.id, date, ml: entry.ml },
                  { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) },
                ),
            },
          });
        },
        onError: (e) => toast.show(t('water.notSaved', { error: errorMessage(e) }), { variant: 'error' }),
      },
    );
  };

  return (
    <Card title={t('water.title')}>
      <p className="flex items-baseline gap-1.5">
        <span className="text-4xl font-bold tabular-nums text-water" data-testid="water-total">
          {formatQuantityValue('volume', totalMl)}
        </span>
        <span className="text-muted tabular-nums">
          {target ? `/ ${formatQuantity('volume', target)}` : displayUnit('volume')}
        </span>
      </p>
      <div
        className="mt-3 flex flex-wrap gap-1.5 text-water"
        role="progressbar"
        aria-label={t('water.drunk')}
        aria-valuemin={0}
        aria-valuemax={target ?? undefined}
        aria-valuenow={Math.round(totalMl)}
      >
        {Array.from({ length: glasses }, (_, i) => {
          const per = (target ?? glasses * GLASS_ML) / glasses;
          const fill = Math.max(0, Math.min(1, (totalMl - i * per) / per));
          return <Drop key={i} fill={fill} />;
        })}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button variant="secondary" onClick={() => addMl(250)} data-testid="water-add-250" aria-label={t('water.addAria', { amount: formatQuantity('volume', 250) })}>
          +{formatQuantity('volume', 250)}
        </Button>
        <Button variant="secondary" onClick={() => addMl(500)} data-testid="water-add-500" aria-label={t('water.addAria', { amount: formatQuantity('volume', 500) })}>
          +{formatQuantity('volume', 500)}
        </Button>
      </div>
    </Card>
  );
}
