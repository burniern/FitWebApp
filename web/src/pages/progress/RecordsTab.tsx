import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useRecords } from '../../api/training';
import { EmptyState, ErrorState, Spinner } from '../../components';
import { IconChevronRight, IconProgress } from '../../components/icons';
import { formatKg, formatShortDate, getFormatLocale } from '../../lib/format';

/** Onglet « Records » de Progrès : records personnels par exercice → fiche exercice (progression). */
export function RecordsTab() {
  const { t } = useTranslation('progress');
  const records = useRecords();
  const [q, setQ] = useState('');
  const locale = getFormatLocale();
  const list = useMemo(() => {
    const all = [...(records.data ?? [])].sort((a, b) => a.exercise_name.localeCompare(b.exercise_name, locale));
    const needle = q.trim().toLocaleLowerCase(locale);
    return needle ? all.filter((r) => r.exercise_name.toLocaleLowerCase(locale).includes(needle)) : all;
  }, [records.data, q, locale]);

  if (records.isPending) {
    return (
      <div className="flex justify-center py-16 text-accent">
        <Spinner size={32} />
      </div>
    );
  }
  if (records.isError) return <ErrorState error={records.error} onRetry={() => void records.refetch()} />;
  if (records.data.length === 0) {
    return (
      <EmptyState
        icon={<IconProgress />}
        title={t('records.emptyTitle')}
        description={t('records.emptyText')}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-4">
      {records.data.length > 8 && (
        <input
          type="search"
          inputMode="search"
          placeholder={t('records.filter')}
          aria-label={t('records.filterAria')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted focus:border-accent focus:outline-none lg:max-w-md"
        />
      )}
      <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {list.map((r) => (
          <li key={r.exercise_id}>
            <Link
              to={`/entrainement/exercices/${encodeURIComponent(r.exercise_id)}`}
              data-testid="records-item"
              className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 hover:bg-surface2 active:bg-surface2"
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold">{r.exercise_name}</span>
                <span className="mt-1 grid grid-cols-3 gap-2 text-sm tabular-nums">
                  <span>
                    <span className="block text-xs text-muted">{t('records.maxLoad')}</span>
                    <span className="block font-medium">
                      {formatKg(r.max_weight_kg)} × {r.max_weight_reps}
                    </span>
                    <span className="block text-xs text-muted">{formatShortDate(r.max_weight_date)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted">{t('records.e1rm')}</span>
                    <span className="block font-medium">{formatKg(r.best_e1rm_kg)}</span>
                    <span className="block text-xs text-muted">{formatShortDate(r.best_e1rm_date)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted">{t('records.volume')}</span>
                    <span className="block font-medium">{formatKg(r.best_volume_kg, 0)}</span>
                    <span className="block text-xs text-muted">{formatShortDate(r.best_volume_date)}</span>
                  </span>
                </span>
              </span>
              <IconChevronRight size={20} className="shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="py-6 text-center text-sm text-muted">{t('records.noMatch')}</p>}
    </div>
  );
}
