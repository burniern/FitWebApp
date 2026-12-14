import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { ReviewInsight, WeeklyReview } from '@shared/types';
import { addDays, weekStart } from '@shared/nutritionPlus';
import { useWeeklyReview } from '../../api/nutritionPlus';
import { Card, ErrorState, MacroBar, PageSpinner } from '../../components';
import { MoreOptions } from '../../components/food';
import { IconChevronRight } from '../../components/icons';
import { MotivationCard } from '../../components/social/MotivationCard';
import { cn } from '../../lib/cn';
import { dateFormat, formatDate, formatGrams, formatKcal, formatKg, formatNumber, formatQuantity } from '../../lib/format';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Paramètres d'un constat formatés dans les unités de l'utilisateur. */
export function insightParams(i: ReviewInsight): Record<string, string> {
  const p = i.params;
  const n = (v: number | undefined) => formatNumber(v ?? 0, 0);
  switch (i.key) {
    case 'energy_above':
    case 'energy_below':
      return { kcal: formatKcal(p.kcal) };
    case 'protein_good':
      return { grams: formatGrams(p.grams, 0) };
    case 'protein_low':
      return { grams: formatGrams(p.grams, 0), target: formatGrams(p.target, 0) };
    case 'water_good':
      return { ml: formatQuantity('volume', p.ml) };
    case 'water_low':
      return { ml: formatQuantity('volume', p.ml), target: formatQuantity('volume', p.target) };
    case 'weight_change':
      return { kg: formatKg(Math.abs(p.kg ?? 0)) };
    default:
      return { days: n(p.days), total: n(p.total), sessions: n(p.sessions) };
  }
}

/** Contexte i18n d'un constat (pluriels, sens de la variation du poids). */
function insightOptions(i: ReviewInsight): Record<string, unknown> {
  const opts: Record<string, unknown> = { ...insightParams(i) };
  if (typeof i.params.days === 'number') opts.count = i.params.days;
  if (i.key === 'activity') opts.count = i.params.sessions;
  if (i.key === 'weight_change') opts.context = (i.params.kg ?? 0) > 0 ? 'up' : (i.params.kg ?? 0) < 0 ? 'down' : 'stable';
  return opts;
}

/** Progrès › Bilan : semaine du lundi au dimanche (fuseau de l'utilisateur), navigation semaine par semaine. */
export function ReviewTab() {
  const { t } = useTranslation('progress');
  const [params, setParams] = useSearchParams();
  const raw = params.get('semaine');
  const start = raw && ISO_RE.test(raw) ? weekStart(raw) : null;
  const review = useWeeklyReview(start);
  const go = (s: string) => setParams({ onglet: 'bilan', semaine: s }, { replace: true });

  if (review.isPending) return <PageSpinner />;
  if (review.isError && !review.data) return <ErrorState error={review.error} onRetry={() => void review.refetch()} />;
  const r = review.data!;
  return (
    <div className="flex flex-col gap-4" data-testid="review-tab">
      <nav className="flex items-center gap-2" aria-label={t('review.navLabel')}>
        <button
          type="button"
          onClick={() => go(addDays(r.week_start, -7))}
          aria-label={t('review.previous')}
          data-testid="review-prev"
          className="flex min-h-touch min-w-touch items-center justify-center rounded-full border border-divider bg-surface hover:bg-surface2 active:bg-surface2"
        >
          <IconChevronRight className="rotate-180 rtl:rotate-0" />
        </button>
        <h2 className="flex-1 text-center font-semibold" data-testid="review-week">
          {r.current ? t('review.thisWeek') : t('review.weekOf', { from: formatDate(r.week_start), to: formatDate(r.week_end) })}
        </h2>
        <button
          type="button"
          onClick={() => go(addDays(r.week_start, 7))}
          disabled={!r.has_next}
          aria-label={t('review.next')}
          data-testid="review-next"
          className="flex min-h-touch min-w-touch items-center justify-center rounded-full border border-divider bg-surface hover:bg-surface2 active:bg-surface2 disabled:opacity-40"
        >
          <IconChevronRight className="rtl:rotate-180" />
        </button>
      </nav>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          <Insights review={r} />
          <Regularity review={r} />
          <Energy review={r} />
        </div>
        <div className="flex flex-col gap-4">
          <MoreOptions testId="review-more">
            <Macros review={r} />
            <WaterWeight review={r} />
            <Activities review={r} />
          </MoreOptions>
        </div>
      </div>
      <MotivationCard />
    </div>
  );
}

function Insights({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation('progress');
  if (review.insights.length === 0) return null;
  return (
    <Card title={t('review.insightsTitle')}>
      <ul className="flex flex-col gap-2" data-testid="review-insights">
        {review.insights.map((i) => (
          <li
            key={i.key}
            data-testid={`review-insight-${i.key}`}
            className={cn(
              'rounded-xl border p-3',
              i.tone === 'positive' ? 'border-accent/30 bg-accent/10' : i.tone === 'tip' ? 'border-carbs/30 bg-carbs/10' : 'border-divider bg-surface2',
            )}
          >
            {t(`review.insights.${i.key}`, insightOptions(i))}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Regularity({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation('progress');
  const weekday = dateFormat({ weekday: 'narrow' });
  const longDay = dateFormat({ weekday: 'long' });
  return (
    <Card title={t('review.regularityTitle')}>
      <p className="text-3xl font-bold tabular-nums" data-testid="review-logged">
        {t('review.loggedDays', { n: formatNumber(review.logged_days, 0), total: formatNumber(review.days_elapsed, 0) })}
      </p>
      <ol className="mt-3 grid grid-cols-7 gap-1" aria-label={t('review.daysLabel')}>
        {review.days.map((d) => {
          const date = new Date(`${d.date}T12:00:00`);
          const status = d.future ? 'future' : !d.logged ? 'empty' : d.in_target ? 'target' : 'logged';
          return (
            <li key={d.date} className="flex flex-col items-center gap-1">
              <span className="text-xs text-muted" aria-hidden="true">
                {weekday.format(date)}
              </span>
              <span
                role="img"
                aria-label={t(`review.dayStatus.${status}`, { day: longDay.format(date) })}
                className={cn(
                  'h-8 w-8 rounded-full border-2',
                  status === 'target' && 'border-accent bg-accent',
                  status === 'logged' && 'border-accent bg-accent/30',
                  status === 'empty' && 'border-divider bg-surface2',
                  status === 'future' && 'border-dashed border-divider',
                )}
              />
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-muted">{t('review.legend')}</p>
    </Card>
  );
}

function Energy({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation('progress');
  const avg = review.averages;
  const target = review.target_averages;
  return (
    <Card title={t('review.energyTitle')}>
      {avg ? (
        <>
          <p className="text-3xl font-bold tabular-nums" data-testid="review-avg-kcal">
            {formatKcal(avg.kcal)}
            <span className="ms-1 text-base font-medium text-muted">{t('review.perDay')}</span>
          </p>
          {target && <p className="text-muted">{t('review.targetAvg', { kcal: formatKcal(target.kcal) })}</p>}
          {target && (
            <p className="mt-2 font-semibold" data-testid="review-in-target">
              {t('review.inTarget', { count: review.in_target_days, n: formatNumber(review.in_target_days, 0), total: formatNumber(review.logged_days, 0) })}
            </p>
          )}
        </>
      ) : (
        <p className="text-muted">{t('review.noData')}</p>
      )}
    </Card>
  );
}

function Macros({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation(['progress', 'common']);
  const avg = review.averages;
  if (!avg) return null;
  const target = review.target_averages;
  return (
    <Card title={t('review.macrosTitle')}>
      <div className="flex flex-col gap-3">
        <MacroBar label={t('common:macros.protein')} value={avg.protein_g} target={target?.protein_g ?? null} tone="protein" />
        <MacroBar label={t('common:macros.carbs')} value={avg.carbs_g} target={target?.carbs_g ?? null} tone="carbs" />
        <MacroBar label={t('common:macros.fat')} value={avg.fat_g} target={target?.fat_g ?? null} tone="fat" />
      </div>
    </Card>
  );
}

function WaterWeight({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation('progress');
  const w = review.weight;
  return (
    <Card title={t('review.waterWeightTitle')}>
      <dl className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-surface2 p-3">
          <dt className="text-sm text-muted">{t('review.waterAvg')}</dt>
          <dd className="text-xl font-bold tabular-nums">{formatQuantity('volume', review.water.avg_ml)}</dd>
          {review.water.target_ml !== null && (
            <dd className="text-sm text-muted">{t('review.waterDays', { count: review.water.days_reached, n: formatNumber(review.water.days_reached, 0) })}</dd>
          )}
        </div>
        <div className="rounded-xl bg-surface2 p-3">
          <dt className="text-sm text-muted">{t('review.weightAvg')}</dt>
          <dd className="text-xl font-bold tabular-nums" data-testid="review-weight">
            {w ? formatKg(w.avg_kg) : '–'}
          </dd>
          {w?.change_kg !== null && w?.change_kg !== undefined && (
            <dd className="text-sm tabular-nums text-muted">
              {t('review.weightChange', { change: `${w.change_kg > 0 ? '+' : w.change_kg < 0 ? '−' : '±'}${formatKg(Math.abs(w.change_kg))}` })}
            </dd>
          )}
        </div>
      </dl>
    </Card>
  );
}

function Activities({ review }: { review: WeeklyReview }) {
  const { t } = useTranslation('progress');
  return (
    <Card title={t('review.activityTitle')}>
      {review.activities.length === 0 ? (
        <p className="text-muted">{t('review.noActivity')}</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {review.activities.map((a) => (
            <li key={a.kind} className="flex justify-between gap-2">
              <span>{t(`review.activity.${a.kind === 'strength' || a.kind === 'cardio' ? a.kind : 'other'}`)}</span>
              <span className="tabular-nums">
                {t('review.sessions', { count: a.sessions, n: formatNumber(a.sessions, 0), minutes: formatNumber(a.minutes, 0) })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
