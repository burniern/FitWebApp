import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CardioActivity, CardioPaceDistance, CardioRecords, CardioSession, CardioStats, CardioWeek } from '@shared/types';
import { PACE_RECORD_DISTANCES } from '@shared/cardio';
import { Button, Card, ConfirmSheet, EmptyState } from '../../../components';
import { IconChevronRight, IconTraining } from '../../../components/icons';
import { CARDIO_ORDER, activityLabel, formatCardioRate, formatPacePerKm, stopwatch, stopwatchElapsed, useStopwatch } from '../../../lib/cardio';
import { cn } from '../../../lib/cn';
import { formatDateWithYear, formatDistance, formatDuration, formatDurationText, formatKcal, formatNumber, formatShortDate, formatTime } from '../../../lib/format';
import { displayUnit, toDisplay } from '../../../lib/units';
import { Badge, ChipGroup } from '../hub/ui';

const TimeChart = lazy(() => import('../../../components/body/TimeChart').then((m) => ({ default: m.TimeChart })));

// ───────────── Chronomètre ─────────────

/** Chronomètre simple : démarrer, pause, reprendre, terminer (→ saisie préremplie). Survit au rechargement. */
export function StopwatchCard() {
  const { t } = useTranslation(['training', 'common']);
  const navigate = useNavigate();
  const sw = useStopwatch();
  const [activity, setActivity] = useState<CardioActivity>('run');
  const [now, setNow] = useState(() => Date.now());
  const [confirmCancel, setConfirmCancel] = useState(false);
  const running = sw?.running_since != null;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  if (!sw) {
    return (
      <Card title={t('cardio.stopwatch.title')} data-testid="cardio-stopwatch">
        <div className="flex flex-col gap-3">
          <ChipGroup
            label={t('cardio.fields.activity')}
            options={CARDIO_ORDER.map((a) => ({ value: a, label: activityLabel(a) }))}
            value={activity}
            onToggle={setActivity}
            testIdPrefix="stopwatch-activity"
          />
          <Button size="lg" block onClick={() => stopwatch.start(activity)} data-testid="stopwatch-start">
            {t('cardio.stopwatch.start')}
          </Button>
          <p className="text-sm text-muted">{t('cardio.stopwatch.hint')}</p>
        </div>
      </Card>
    );
  }
  const elapsed = stopwatchElapsed(sw, now);
  return (
    <Card title={t('cardio.stopwatch.title')} data-testid="cardio-stopwatch">
      <p className="text-sm text-muted">
        {activityLabel(sw.activity)} · {running ? t('cardio.stopwatch.running') : t('cardio.stopwatch.paused')}
      </p>
      <p
        className="my-2 text-center text-[min(4rem,18cqi)] font-bold leading-none tabular-nums"
        role="timer"
        aria-label={t('cardio.stopwatch.elapsedAria', { time: formatDurationText(elapsed) })}
        data-testid="stopwatch-time"
      >
        {formatDuration(elapsed)}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {running ? (
          <Button size="lg" variant="secondary" onClick={() => stopwatch.pause()} data-testid="stopwatch-pause">
            {t('cardio.stopwatch.pause')}
          </Button>
        ) : (
          <Button size="lg" variant="secondary" onClick={() => stopwatch.resume()} data-testid="stopwatch-resume">
            {t('cardio.stopwatch.resume')}
          </Button>
        )}
        <Button size="lg" onClick={() => navigate('/entrainement/cardio/nouveau?chrono=1')} data-testid="stopwatch-finish">
          {t('cardio.stopwatch.finish')}
        </Button>
      </div>
      <Button variant="ghost" block className="mt-2" onClick={() => setConfirmCancel(true)} data-testid="stopwatch-cancel">
        {t('cardio.stopwatch.cancel')}
      </Button>
      <ConfirmSheet
        open={confirmCancel}
        title={t('cardio.stopwatch.cancelConfirm')}
        confirmLabel={t('cardio.stopwatch.cancel')}
        onConfirm={() => {
          stopwatch.clear();
          setConfirmCancel(false);
        }}
        onClose={() => setConfirmCancel(false)}
      />
    </Card>
  );
}

// ───────────── Semaine ─────────────

/** Résumé de la semaine en cours + barres des dernières semaines (distance ou durée). */
export function WeekSummary({ weeks }: { weeks: CardioWeek[] }) {
  const { t } = useTranslation(['training', 'common']);
  const current = weeks[weeks.length - 1];
  const useDistance = weeks.some((w) => w.distance_m > 0);
  const max = Math.max(1, ...weeks.map((w) => (useDistance ? w.distance_m : w.duration_s)));
  return (
    <Card title={t('cardio.week.title')} data-testid="cardio-week">
      {current && (
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(7rem,100%),1fr))] gap-2 text-center">
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('cardio.week.sessions')}</dt>
            <dd className="text-xl font-bold tabular-nums" data-testid="cardio-week-sessions">
              {formatNumber(current.sessions, 0)}
            </dd>
          </div>
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('cardio.fields.distance')}</dt>
            <dd className="text-xl font-bold tabular-nums" data-testid="cardio-week-distance">
              {formatDistance(current.distance_m, 1)}
            </dd>
          </div>
          <div className="rounded-xl bg-surface2 px-3 py-2">
            <dt className="text-xs text-muted">{t('cardio.fields.duration')}</dt>
            <dd className="text-xl font-bold tabular-nums" data-testid="cardio-week-time">
              {formatDurationText(current.duration_s)}
            </dd>
          </div>
        </dl>
      )}
      {current && current.energy_kcal > 0 && (
        <p className="mt-2 text-sm tabular-nums text-muted">{t('cardio.energyValue', { energy: formatKcal(current.energy_kcal) })}</p>
      )}
      {weeks.length > 1 && (
        <>
          <h3 className="mb-2 mt-4 text-sm font-medium text-muted">{useDistance ? t('cardio.week.chartDistance') : t('cardio.week.chartTime')}</h3>
          <ol className="flex h-28 items-end gap-1" aria-label={useDistance ? t('cardio.week.chartDistance') : t('cardio.week.chartTime')}>
            {weeks.map((w) => {
              const v = useDistance ? w.distance_m : w.duration_s;
              const label = t('cardio.labelValue', {
                label: t('cardio.week.of', { date: formatShortDate(w.week_start) }),
                value: useDistance ? formatDistance(w.distance_m, 1) : formatDurationText(w.duration_s),
              });
              return (
                <li key={w.week_start} className="flex h-full min-w-0 flex-1 flex-col justify-end" aria-label={label} title={label}>
                  <span
                    className={cn('block w-full rounded-t-md', w === current ? 'bg-accent' : 'bg-accent/40')}
                    style={{ height: `${Math.max(v > 0 ? 4 : 1, (v / max) * 100)}%` }}
                  />
                </li>
              );
            })}
          </ol>
        </>
      )}
    </Card>
  );
}

// ───────────── Records ─────────────

const PACE_LABEL: Record<CardioPaceDistance, string> = { '1000': '1', '5000': '5', '10000': '10' };

/** Records par activité : distance et durée les plus longues, meilleure allure sur 1 / 5 / 10 km. */
export function RecordsCard({ records }: { records: CardioRecords[] }) {
  const { t } = useTranslation(['training', 'common']);
  const sorted = [...records].sort((a, b) => CARDIO_ORDER.indexOf(a.activity) - CARDIO_ORDER.indexOf(b.activity));
  return (
    <Card title={t('cardio.records.title')} data-testid="cardio-records">
      {sorted.length === 0 ? (
        <p className="text-muted">{t('cardio.records.empty')}</p>
      ) : (
        <div className="flex flex-col gap-4">
          {sorted.map((r) => (
            <section key={r.activity} data-testid={`cardio-records-${r.activity}`}>
              <h3 className="mb-1 font-semibold">
                {activityLabel(r.activity)} <span className="text-sm font-normal text-muted">· {t('cardio.records.sessions', { count: r.sessions })}</span>
              </h3>
              <ul className="flex flex-col divide-y divide-divider rounded-xl bg-surface2">
                {r.longest_distance && (
                  <RecordRow label={t('cardio.records.longestDistance')} value={formatDistance(r.longest_distance.distance_m)} date={r.longest_distance.date} id={r.longest_distance.session_id} testId="record-distance" />
                )}
                {r.longest_duration && (
                  <RecordRow label={t('cardio.records.longestDuration')} value={formatDuration(r.longest_duration.duration_s)} date={r.longest_duration.date} id={r.longest_duration.session_id} testId="record-duration" />
                )}
                {PACE_RECORD_DISTANCES.map((d) => {
                  const best = r.best_pace[d];
                  return best ? (
                    <RecordRow
                      key={d}
                      label={t('cardio.records.bestPace', { km: PACE_LABEL[d] })}
                      value={formatPacePerKm(best.pace_s_per_km)}
                      date={best.date}
                      id={best.session_id}
                      testId={`record-pace-${d}`}
                    />
                  ) : null;
                })}
              </ul>
            </section>
          ))}
          <p className="text-sm text-muted">{t('cardio.records.paceNote')}</p>
        </div>
      )}
    </Card>
  );
}

function RecordRow({ label, value, date, id, testId }: { label: string; value: string; date: string; id: string; testId: string }) {
  return (
    <li>
      <Link to={`/entrainement/cardio/${id}`} className="flex min-h-touch items-center justify-between gap-3 px-3 py-2" data-testid={testId}>
        <span className="min-w-0">
          <span className="block text-sm">{label}</span>
          <span className="block text-xs text-muted">{formatDateWithYear(date)}</span>
        </span>
        <span className="shrink-0 text-lg font-bold tabular-nums">{value}</span>
      </Link>
    </li>
  );
}

// ───────────── Progression ─────────────

/** Courbe de progression par séance : distance (si renseignée), sinon durée (minutes). */
export function ProgressChart({ stats, activity }: { stats: CardioStats; activity: CardioActivity | null }) {
  const { t } = useTranslation(['training', 'common']);
  const points = stats.progress.filter((p) => !activity || p.activity === activity);
  const withDistance = points.filter((p) => p.distance_m !== null && p.distance_m > 0);
  const useDistance = withDistance.length >= 2;
  const data = useMemo(
    () =>
      (useDistance ? withDistance : points).map((p) => ({
        t: Date.parse(`${p.date}T12:00:00Z`),
        v: useDistance ? Math.round(toDisplay('distance', p.distance_m ?? 0) * 100) / 100 : Math.round(p.duration_s / 6) / 10,
      })),
    [points, withDistance, useDistance],
  );
  if (points.length < 2) return null;
  const unit = useDistance ? displayUnit('distance') : 'min';
  const what = useDistance ? t('cardio.fields.distance') : t('cardio.fields.duration');
  return (
    <Card title={t('cardio.progress.title')} data-testid="cardio-progress">
      <Suspense fallback={<div className="h-[220px]" />}>
        <TimeChart data={data} series={[{ key: 'v', name: what, dots: true }]} unit={unit} decimals={useDistance ? 2 : 0} ariaLabel={t('cardio.progress.aria', { what })} />
      </Suspense>
    </Card>
  );
}

// ───────────── Historique ─────────────

export function CardioSessionRow({ s, pending }: { s: CardioSession; pending?: boolean }) {
  const { t } = useTranslation(['training', 'common']);
  const rate = formatCardioRate(s.activity, s.distance_m, s.duration_s);
  return (
    <li>
      <Link to={`/entrainement/cardio/${s.id}`} data-testid="cardio-item" className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="break-words font-medium">{activityLabel(s.activity)}</span>
            {pending && <Badge>{t('cardio.pendingSync')}</Badge>}
          </span>
          <span className="block text-sm text-muted">
            {formatDateWithYear(s.started_at)} · {formatTime(s.started_at)}
          </span>
          <span className="block text-sm tabular-nums text-muted">
            {[formatDuration(s.duration_s), s.distance_m ? formatDistance(s.distance_m) : null, rate, s.energy_kcal !== null ? `≈ ${formatKcal(s.energy_kcal)}` : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

export function CardioHistory({ sessions, pendingIds }: { sessions: CardioSession[]; pendingIds: ReadonlySet<string> }) {
  const { t } = useTranslation(['training', 'common']);
  if (sessions.length === 0) {
    return <EmptyState icon={<IconTraining />} title={t('cardio.history.emptyTitle')} description={t('cardio.history.emptyText')} />;
  }
  return (
    <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface" data-testid="cardio-history">
      {sessions.map((s) => (
        <CardioSessionRow key={s.id} s={s} pending={pendingIds.has(s.id)} />
      ))}
    </ul>
  );
}
