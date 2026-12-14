import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ShareCategory } from '@shared/types';
import { isApiError } from '../../api/client';
import { useSharedOverview, useSharedPart } from '../../api/social';
import { Card, EmptyState, ErrorState, PageHeader, SegmentedControl, useWideLayout } from '../../components';
import { MEASUREMENT_FIELDS, measurementLabel } from '../../lib/body';
import { activityLabel } from '../../lib/cardio';
import { formatDay } from '../../lib/datetime';
import { formatDistance, formatDurationText, formatGrams, formatKcal, formatKg, formatMl, formatNumber, formatQuantity } from '../../lib/format';
import { mealLabel } from '../../lib/meals';
import { ListCard, Loading, Row } from './ui';

/**
 * Vue « coach » d'un partage reçu : lecture seule, catégories accordées seulement. Le serveur vérifie le partage
 * (actif, non expiré, catégorie) à chaque requête et journalise la consultation, visible par le propriétaire.
 */
export function SharedViewPage() {
  const { t } = useTranslation('social');
  const id = Number(useParams().id);
  const overview = useSharedOverview(id);
  const [tab, setTab] = useState<ShareCategory | null>(null);
  useWideLayout();

  if (overview.isPending) return <Loading />;
  if (overview.isError) {
    return (
      <>
        <PageHeader title={t('shared.title')} back />
        {isApiError(overview.error) && overview.error.status === 404 ? (
          <EmptyState title={t('shared.gone')} description={t('shared.goneHint')} />
        ) : (
          <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        )}
      </>
    );
  }
  const o = overview.data;
  const current = tab && o.categories.includes(tab) ? tab : o.categories[0]!;
  return (
    <>
      <PageHeader
        title={t('shared.of', { pseudo: o.owner.pseudo })}
        subtitle={o.expires_on ? t('shares.until', { date: formatDay(o.expires_on) }) : t('shared.readOnly')}
        back
      />
      <div className="flex flex-col gap-4 pb-6" data-testid="shared-view">
        <p className="rounded-xl bg-surface2 px-3 py-2 text-sm text-muted">{t('shared.notice')}</p>
        {o.categories.length > 1 && (
          <SegmentedControl
            ariaLabel={t('shares.what')}
            options={o.categories.map((c) => ({ value: c, label: t(`shares.category.${c}`) }))}
            value={current}
            onChange={setTab}
            testIdPrefix="shared-tab"
          />
        )}
        {current === 'weight' && <WeightPart id={id} />}
        {current === 'measurements' && <MeasurementsPart id={id} />}
        {current === 'training' && <TrainingPart id={id} />}
        {current === 'nutrition' && <NutritionPart id={id} />}
      </div>
    </>
  );
}

function PartState({ q }: { q: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown } }) {
  const { t } = useTranslation('social');
  if (q.isPending) return <Loading />;
  if (isApiError(q.error) && q.error.status === 404) return <EmptyState title={t('shared.gone')} description={t('shared.goneHint')} />;
  return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
}

function WeightPart({ id }: { id: number }) {
  const { t } = useTranslation('social');
  const q = useSharedPart(id, 'weight', true);
  if (!q.data) return <PartState q={q} />;
  return (
    <ListCard title={t('shares.category.weight')} empty={t('shared.empty')} testId="shared-weight">
      {[...q.data.weights].reverse().map((w) => (
        <Row key={w.date} title={<span className="tabular-nums">{formatKg(w.weight_kg)}</span>} detail={formatDay(w.date)} />
      ))}
    </ListCard>
  );
}

function MeasurementsPart({ id }: { id: number }) {
  const { t } = useTranslation('social');
  const q = useSharedPart(id, 'measurements', true);
  if (!q.data) return <PartState q={q} />;
  return (
    <ListCard title={t('shares.category.measurements')} empty={t('shared.empty')} testId="shared-measurements">
      {[...q.data.measurements].reverse().map((m) => (
        <Row
          key={m.date}
          title={formatDay(m.date)}
          detail={MEASUREMENT_FIELDS.filter((f) => m[f.key] !== null)
            .map((f) => `${measurementLabel(f.key)} ${f.unit === '%' ? `${formatNumber(m[f.key] ?? 0, 1)} %` : formatQuantity('length', m[f.key])}`)
            .join(' · ')}
        />
      ))}
    </ListCard>
  );
}

function TrainingPart({ id }: { id: number }) {
  const { t } = useTranslation('social');
  const q = useSharedPart(id, 'training', true);
  if (!q.data) return <PartState q={q} />;
  const { workouts, cardio } = q.data;
  return (
    <div className="flex flex-col gap-4" data-testid="shared-training">
      {workouts.length === 0 && cardio.length === 0 && <p className="text-muted">{t('shared.empty')}</p>}
      {workouts.map((w, i) => (
        <Card key={i} title={w.name}>
          <p className="mb-2 text-sm text-muted">
            {[formatDay(w.date), w.duration_s ? formatDurationText(w.duration_s) : null].filter(Boolean).join(' · ')}
          </p>
          <ul className="flex flex-col gap-1">
            {w.exercises.map((e, j) => (
              <li key={j}>
                <span className="font-medium">{e.name}</span>
                <span className="block text-sm tabular-nums text-muted">
                  {e.sets
                    .map((s) =>
                      s.duration_s !== null
                        ? formatDurationText(s.duration_s)
                        : `${s.reps ?? '–'} × ${s.weight_kg !== null ? formatKg(s.weight_kg) : t('shared.bodyweight')}`,
                    )
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {cardio.length > 0 && (
        <ListCard title={t('shared.cardio')}>
          {cardio.map((c, i) => (
            <Row
              key={i}
              title={activityLabel(c.activity)}
              detail={[formatDay(c.date), formatDurationText(c.duration_s), c.distance_m ? formatDistance(c.distance_m) : null].filter(Boolean).join(' · ')}
            />
          ))}
        </ListCard>
      )}
    </div>
  );
}

function NutritionPart({ id }: { id: number }) {
  const { t } = useTranslation('social');
  const q = useSharedPart(id, 'nutrition', true);
  if (!q.data) return <PartState q={q} />;
  return (
    <div className="flex flex-col gap-4" data-testid="shared-nutrition">
      {q.data.days.length === 0 && <p className="text-muted">{t('shared.empty')}</p>}
      {[...q.data.days].reverse().map((d) => (
        <Card key={d.date} title={formatDay(d.date)}>
          <p className="tabular-nums">
            {formatKcal(d.kcal)} · {t('shared.protein')} {formatGrams(d.protein_g, 0)} · {t('shared.carbs')} {formatGrams(d.carbs_g, 0)} · {t('shared.fat')}{' '}
            {formatGrams(d.fat_g, 0)} · {t('shared.water')} {formatMl(d.water_ml)}
          </p>
          {d.entries.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {d.entries.map((e, i) => (
                <li key={i} className="flex flex-wrap justify-between gap-x-3">
                  <span className="min-w-0 break-words">
                    {mealLabel(e.meal)} · {e.name}
                  </span>
                  <span className="tabular-nums text-muted">
                    {formatQuantity('mass', e.quantity_g, 0)} · {formatKcal(e.kcal)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
