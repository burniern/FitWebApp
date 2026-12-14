import type { ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { HealthReport, ReportStat } from '@shared/types';
import { useReport } from '../../api/health';
import { Button, ErrorState, Spinner } from '../../components';
import { IconBack, IconPrint } from '../../components/icons';
import { MEASUREMENT_FIELDS, measurementDisplay, measurementLabel } from '../../lib/body';
import { activityLabel } from '../../lib/cardio';
import { formatDateTime } from '../../lib/datetime';
import {
  formatDate,
  formatDateWithYear,
  formatDistance,
  formatDurationText,
  formatGrams,
  formatKcal,
  formatMl,
  formatNumber,
  formatQuantity,
  todayISO,
} from '../../lib/format';
import { formatBpm, formatMmHg as mmHg, formatSleep, formatSteps, parseReportSearch } from '../../lib/health';
import { labelOf, SEX_OPTIONS } from '../../lib/profile';

/**
 * /rapport?from=&to=&sections= : rapport imprimable (feuille blanche, gros caractères, unités et langue de
 * l'utilisateur). « Imprimer / Enregistrer en PDF » : impression du navigateur, rien ne quitte l'instance.
 * Données factuelles uniquement : aucune interprétation médicale.
 */
export function ReportPrintPage() {
  const { t } = useTranslation('health');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const p = parseReportSearch(params, todayISO());
  const report = useReport(p.from, p.to, p.sections);

  return (
    <div className="min-h-screen bg-bg px-4 pb-10 pt-safe sm:px-6">
      <div className="no-print sticky top-safe z-10 -mx-4 mb-4 flex flex-wrap items-center gap-2 bg-bg/90 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6">
        <Button variant="ghost" icon={<IconBack size={22} />} onClick={() => navigate(-1)} data-testid="report-back">
          {t('report.back')}
        </Button>
        <span className="flex-1" />
        <Button icon={<IconPrint size={22} />} onClick={() => window.print()} disabled={!report.data} data-testid="report-print">
          {t('report.print')}
        </Button>
      </div>
      {report.isPending ? (
        <div className="flex justify-center py-16 text-accent">
          <Spinner size={32} />
        </div>
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <ReportSheet report={report.data} />
      )}
    </div>
  );
}

function ReportSheet({ report: r }: { report: HealthReport }) {
  const { t } = useTranslation(['health', 'common']);
  const u = r.user;
  return (
    <article className="report-sheet mx-auto max-w-3xl rounded-2xl p-6 shadow-lg sm:p-10" data-testid="report-sheet">
      <header>
        <p className="muted text-sm">{t('common:appName')}</p>
        <h1 className="text-2xl font-bold">{t('report.sheetTitle')}</h1>
        <p className="text-lg font-semibold">{u.display_name}</p>
        <p className="muted">
          {[
            u.birth_year ? t('report.born', { year: u.birth_year }) : null,
            u.sex ? labelOf(SEX_OPTIONS, u.sex) : null,
            u.height_cm ? t('report.height', { value: formatQuantity('height', u.height_cm, 0) }) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <p className="mt-2">{t('report.periodText', { from: formatDateWithYear(r.from), to: formatDateWithYear(r.to) })}</p>
        <p className="muted text-sm">{t('report.generated', { when: formatDateTime(r.generated_at) })}</p>
      </header>

      {r.weight && (
        <Section title={t('report.sections.weight')} empty={r.weight.stat.count === 0}>
          <StatTable
            rows={[
              [t('report.first'), r.weight.first === null ? '—' : formatQuantity('weight', r.weight.first)],
              [t('report.last'), r.weight.last === null ? '—' : formatQuantity('weight', r.weight.last)],
              [t('report.change'), r.weight.change_kg === null ? '—' : signed(r.weight.change_kg, (v) => formatQuantity('weight', v))],
            ]}
          />
          <StatRow label={t('report.measures')} stat={r.weight.stat} fmt={(v) => formatQuantity('weight', v)} />
        </Section>
      )}

      {r.measurements && (
        <Section title={t('report.sections.measurements')} empty={r.measurements.count === 0}>
          <table>
            <thead>
              <tr>
                <th>{t('report.measure')}</th>
                <th className="num">{r.measurements.first ? formatDate(r.measurements.first.date) : '—'}</th>
                <th className="num">{r.measurements.last ? formatDate(r.measurements.last.date) : '—'}</th>
              </tr>
            </thead>
            <tbody>
              {MEASUREMENT_FIELDS.filter((f) => r.measurements!.first?.[f.key] != null || r.measurements!.last?.[f.key] != null).map((f) => {
                const cell = (v: number | null | undefined) => {
                  if (v === null || v === undefined) return '—';
                  const d = measurementDisplay(f.unit, v);
                  return `${d.value} ${d.unit}`;
                };
                return (
                  <tr key={f.key}>
                    <td>{measurementLabel(f.key)}</td>
                    <td className="num">{cell(r.measurements!.first?.[f.key])}</td>
                    <td className="num">{cell(r.measurements!.last?.[f.key])}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Section>
      )}

      {r.nutrition && (
        <Section title={t('report.sections.nutrition')} empty={r.nutrition.days_logged === 0}>
          <p className="mb-2">{t('report.daysLogged', { count: r.nutrition.days_logged })}</p>
          <table>
            <StatHead />
            <tbody>
              <StatTr label={t('report.kcal')} stat={r.nutrition.kcal} fmt={formatKcal} />
              <StatTr label={t('report.protein')} stat={r.nutrition.protein_g} fmt={(v) => formatGrams(v, 0)} />
              <StatTr label={t('report.carbs')} stat={r.nutrition.carbs_g} fmt={(v) => formatGrams(v, 0)} />
              <StatTr label={t('report.fat')} stat={r.nutrition.fat_g} fmt={(v) => formatGrams(v, 0)} />
              <StatTr label={t('report.water')} stat={r.nutrition.water_ml} fmt={formatMl} />
            </tbody>
          </table>
          {r.nutrition.target_kcal !== null && <p className="muted mt-2">{t('report.target', { value: formatKcal(r.nutrition.target_kcal) })}</p>}
        </Section>
      )}

      {r.training && (
        <Section title={t('report.sections.training')} empty={r.training.sessions === 0}>
          <StatTable
            rows={[
              [t('report.sessions'), formatNumber(r.training.sessions, 0)],
              [t('report.perWeek'), formatNumber(r.training.per_week, 1)],
              [t('report.duration'), formatDurationText(r.training.total_minutes * 60)],
              [t('report.sets'), formatNumber(r.training.sets, 0)],
            ]}
          />
          {r.training.recent.length > 0 && (
            <table className="mt-3">
              <thead>
                <tr>
                  <th>{t('report.date')}</th>
                  <th>{t('report.workout')}</th>
                  <th className="num">{t('report.duration')}</th>
                  <th className="num">{t('report.sets')}</th>
                </tr>
              </thead>
              <tbody>
                {r.training.recent.map((w, i) => (
                  <tr key={`${w.date}-${i}`}>
                    <td>{formatDate(w.date)}</td>
                    <td>{w.name}</td>
                    <td className="num">{formatDurationText(w.minutes * 60)}</td>
                    <td className="num">{formatNumber(w.sets, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      )}

      {r.cardio && (
        <Section title={t('report.sections.cardio')} empty={r.cardio.sessions === 0}>
          <table>
            <thead>
              <tr>
                <th>{t('report.activity')}</th>
                <th className="num">{t('report.sessions')}</th>
                <th className="num">{t('report.duration')}</th>
                <th className="num">{t('report.distance')}</th>
              </tr>
            </thead>
            <tbody>
              {r.cardio.by_activity.map((a) => (
                <tr key={a.activity}>
                  <td>{activityLabel(a.activity)}</td>
                  <td className="num">{formatNumber(a.sessions, 0)}</td>
                  <td className="num">{formatDurationText(a.duration_s)}</td>
                  <td className="num">{a.distance_m > 0 ? formatDistance(a.distance_m, 1) : '—'}</td>
                </tr>
              ))}
              <tr>
                <th>{t('report.total')}</th>
                <th className="num">{formatNumber(r.cardio.sessions, 0)}</th>
                <th className="num">{formatDurationText(r.cardio.duration_s)}</th>
                <th className="num">{r.cardio.distance_m > 0 ? formatDistance(r.cardio.distance_m, 1) : '—'}</th>
              </tr>
            </tbody>
          </table>
        </Section>
      )}

      {r.wellbeing && (
        <Section title={t('report.sections.wellbeing')} empty={r.wellbeing.days === 0}>
          <p className="mb-2">{t('report.daysLogged', { count: r.wellbeing.days })}</p>
          <table>
            <StatHead />
            <tbody>
              <StatTr label={t('fields.sleep_min')} stat={r.wellbeing.sleep_min} fmt={formatSleep} />
              <StatTr label={t('fields.sleep_quality')} stat={r.wellbeing.sleep_quality} fmt={scale} />
              <StatTr label={t('fields.steps')} stat={r.wellbeing.steps} fmt={(v) => formatSteps(Math.round(v))} />
              <StatTr label={t('fields.energy')} stat={r.wellbeing.energy} fmt={scale} />
              <StatTr label={t('fields.mood')} stat={r.wellbeing.mood} fmt={scale} />
            </tbody>
          </table>
        </Section>
      )}

      {r.vitals && (
        <Section title={t('report.sections.vitals')} empty={r.vitals.systolic.count === 0 && r.vitals.resting_hr.count === 0}>
          <table>
            <StatHead />
            <tbody>
              <StatTr label={t('report.systolic')} stat={r.vitals.systolic} fmt={mmHg} />
              <StatTr label={t('report.diastolic')} stat={r.vitals.diastolic} fmt={mmHg} />
              <StatTr label={t('fields.pulse')} stat={r.vitals.pulse} fmt={(v) => formatBpm(Math.round(v))} />
              <StatTr label={t('fields.resting_hr')} stat={r.vitals.resting_hr} fmt={(v) => formatBpm(Math.round(v))} />
            </tbody>
          </table>
          {r.vitals.readings.length > 0 && (
            <table className="mt-3">
              <thead>
                <tr>
                  <th>{t('report.when')}</th>
                  <th className="num">{t('report.bpValue')}</th>
                  <th className="num">{t('fields.pulse')}</th>
                </tr>
              </thead>
              <tbody>
                {r.vitals.readings.map((b) => (
                  <tr key={b.id}>
                    <td>{formatDateTime(b.measured_at)}</td>
                    <td className="num">{`${b.systolic}/${b.diastolic}`}</td>
                    <td className="num">{b.pulse === null ? '—' : formatNumber(b.pulse, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Section>
      )}

      <footer className="muted mt-8 border-t border-[#bbb] pt-3 text-sm">
        <p>{t('report.disclaimer')}</p>
      </footer>
    </article>
  );
}

const scale = (v: number) => `${formatNumber(v, 1)} / 5`;
function signed(v: number, fmt: (abs: number) => string): string {
  if (v === 0) return fmt(0);
  return `${v > 0 ? '+' : '−'}${fmt(Math.abs(v))}`;
}

function Section({ title, empty, children }: { title: string; empty: boolean; children: ReactNode }) {
  const { t } = useTranslation('health');
  return (
    <section>
      <h2>{title}</h2>
      {empty ? <p className="muted">{t('report.noData')}</p> : children}
    </section>
  );
}

function StatTable({ rows }: { rows: Array<[string, string]> }) {
  return (
    <table>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th>{label}</th>
            <td className="num">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StatHead() {
  const { t } = useTranslation('health');
  return (
    <thead>
      <tr>
        <th />
        <th className="num">{t('report.avg')}</th>
        <th className="num">{t('report.min')}</th>
        <th className="num">{t('report.max')}</th>
        <th className="num">{t('report.count')}</th>
      </tr>
    </thead>
  );
}

function StatTr({ label, stat, fmt }: { label: string; stat: ReportStat; fmt: (v: number) => string }) {
  const f = (v: number | null) => (v === null ? '—' : fmt(v));
  return (
    <tr>
      <th>{label}</th>
      <td className="num">{f(stat.avg)}</td>
      <td className="num">{f(stat.min)}</td>
      <td className="num">{f(stat.max)}</td>
      <td className="num">{formatNumber(stat.count, 0)}</td>
    </tr>
  );
}

function StatRow({ label, stat, fmt }: { label: string; stat: ReportStat; fmt: (v: number) => string }) {
  return (
    <table className="mt-3">
      <StatHead />
      <tbody>
        <StatTr label={label} stat={stat} fmt={fmt} />
      </tbody>
    </table>
  );
}
