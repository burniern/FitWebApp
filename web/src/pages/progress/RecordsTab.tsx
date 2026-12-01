import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRecords } from '../../api/training';
import { EmptyState, ErrorState, Spinner } from '../../components';
import { IconChevronRight, IconProgress } from '../../components/icons';
import { formatKg, formatNumber, formatShortDate } from '../../lib/format';

/** Onglet « Records » de Progrès : records personnels par exercice → fiche exercice (progression). */
export function RecordsTab() {
  const records = useRecords();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const all = [...(records.data ?? [])].sort((a, b) => a.exercise_name.localeCompare(b.exercise_name, 'fr'));
    const needle = q.trim().toLocaleLowerCase('fr');
    return needle ? all.filter((r) => r.exercise_name.toLocaleLowerCase('fr').includes(needle)) : all;
  }, [records.data, q]);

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
        title="Aucun record pour l’instant"
        description="Terminez des séances avec des charges : vos meilleures performances apparaîtront ici."
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-4">
      {records.data.length > 8 && (
        <input
          type="search"
          inputMode="search"
          placeholder="Filtrer les exercices"
          aria-label="Filtrer les records par exercice"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="min-h-[48px] w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
        />
      )}
      <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-surface">
        {list.map((r) => (
          <li key={r.exercise_id}>
            <Link
              to={`/entrainement/exercices/${encodeURIComponent(r.exercise_id)}`}
              data-testid="records-item"
              className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.exercise_name}</span>
                <span className="mt-1 grid grid-cols-3 gap-2 text-sm tabular-nums">
                  <span>
                    <span className="block text-xs text-muted">Charge max</span>
                    <span className="block font-medium">
                      {formatKg(r.max_weight_kg)} × {r.max_weight_reps}
                    </span>
                    <span className="block text-xs text-muted">{formatShortDate(r.max_weight_date)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted">1RM estimé</span>
                    <span className="block font-medium">{formatKg(r.best_e1rm_kg)}</span>
                    <span className="block text-xs text-muted">{formatShortDate(r.best_e1rm_date)}</span>
                  </span>
                  <span>
                    <span className="block text-xs text-muted">Volume</span>
                    <span className="block font-medium">{formatNumber(r.best_volume_kg, 0)} kg</span>
                    <span className="block text-xs text-muted">{formatShortDate(r.best_volume_date)}</span>
                  </span>
                </span>
              </span>
              <IconChevronRight size={20} className="shrink-0 text-muted" />
            </Link>
          </li>
        ))}
      </ul>
      {list.length === 0 && <p className="py-6 text-center text-sm text-muted">Aucun exercice ne correspond.</p>}
    </div>
  );
}
