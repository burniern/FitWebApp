import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { DiaryDay, DiaryEntry, Meal } from '@shared/types';
import { useMealLabel } from '../lib/meals';
import { isPendingWater, useAddWater, useDeleteWater, useDiaryDay } from '../api/diary';
import { errorMessage } from '../api/client';
import { Card, ErrorState, MacroBar, PageSpinner, useToast } from '../components';
import { IconChevronRight, IconPlus, IconTrash } from '../components/icons';
import { IconDrop, IconMore } from '../components/food';
import { PlannedMealSlots, plannedForMeal, usePlannedSlots } from '../components/batch/PlannedSlots';
import type { PlannedSlot } from '../api/batch';
import { IconPot } from '../components/icons';
import { cn } from '../lib/cn';
import { formatGrams, formatKcal, formatMl, formatNumber, formatTime, todayISO } from '../lib/format';
import { pct } from '../lib/nutrition';
import { DateNav } from './journal/DateNav';
import { EntrySheet } from './journal/EntrySheet';
import { MealMenuSheet } from './journal/MealMenuSheet';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date du journal lue dans l'URL (?date=) pour la conserver au retour de la page d'ajout. */
export function useJournalDate(): [string, (d: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('date');
  const date = raw && ISO_RE.test(raw) ? raw : todayISO();
  const setDate = (d: string) => setParams(d === todayISO() ? {} : { date: d }, { replace: true });
  return [date, setDate];
}

export function JournalPage() {
  const mealName = useMealLabel();
  const [date, setDate] = useJournalDate();
  const day = useDiaryDay(date);
  const { planned, titleOf } = usePlannedSlots(date);
  const navigate = useNavigate();
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [menuMeal, setMenuMeal] = useState<Meal | null>(null);

  const openAdd = (meal: Meal) => navigate(`/journal/ajouter?date=${date}&repas=${meal}`);

  return (
    <div className="flex flex-col gap-4 pb-4">
      <header className="sticky top-safe z-20 -mx-4 bg-bg/90 px-2 py-1 backdrop-blur">
        <h1 className="sr-only">Journal</h1>
        <DateNav date={date} onChange={setDate} />
      </header>

      {day.isPending ? (
        <PageSpinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : (
        <>
          <DaySummary day={day.data} />
          {mealName.standard().map((m) => (
            <MealSection
              key={m.key}
              meal={m.key}
              label={m.label}
              kcal={day.data.byMeal[m.key]?.kcal ?? 0}
              entries={day.data.entries.filter((e) => e.meal === m.key)}
              planned={plannedForMeal(planned, m.key)}
              titleOf={titleOf}
              onAdd={() => openAdd(m.key)}
              onEdit={setEditing}
              onMenu={() => setMenuMeal(m.key)}
            />
          ))}
          <WaterSection day={day.data} />
          <Link
            to={`/journal/${date}/details`}
            className="flex min-h-touch-lg items-center justify-between rounded-2xl border border-divider bg-surface px-4 font-semibold active:bg-surface2"
            data-testid="journal-details-link"
          >
            Détails nutritionnels
            <IconChevronRight className="text-muted" />
          </Link>
          <Link
            to="/nutrition/batch"
            data-testid="batch-entry"
            className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-accent/30 bg-surface px-4 py-3 active:bg-surface2"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
              <IconPot size={22} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Batch cooking</span>
              <span className="block text-sm text-muted">Planifiez vos repas avec de vraies recettes</span>
            </span>
            <IconChevronRight className="text-muted" />
          </Link>
        </>
      )}

      <EntrySheet entry={editing} onClose={() => setEditing(null)} />
      <MealMenuSheet
        meal={menuMeal}
        date={date}
        entries={day.data?.entries.filter((e) => e.meal === menuMeal) ?? []}
        onClose={() => setMenuMeal(null)}
      />
    </div>
  );
}

function DaySummary({ day }: { day: DiaryDay }) {
  const t = day.targets;
  const eaten = day.totals.kcal;
  const remaining = t ? t.kcal - eaten : null;
  return (
    <Card>
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">Consommé</p>
          <p className="text-4xl font-bold tabular-nums" data-testid="journal-day-kcal">
            {formatNumber(eaten, 0)}
            <span className="ms-1 text-base font-medium text-muted">
              {t ? `/ ${formatNumber(t.kcal, 0)} kcal` : 'kcal'}
            </span>
          </p>
        </div>
        {remaining !== null && (
          <p className={cn('text-end text-sm', remaining < 0 ? 'text-danger' : 'text-muted')}>
            <span className="block text-lg font-semibold tabular-nums">{formatKcal(Math.abs(remaining))}</span>
            {remaining < 0 ? 'de dépassement' : 'restantes'}
          </p>
        )}
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-surface2"
        role="progressbar"
        aria-label="Calories"
        aria-valuemin={0}
        aria-valuemax={t?.kcal}
        aria-valuenow={Math.round(eaten)}
      >
        <div
          className={cn('h-full rounded-full', remaining !== null && remaining < 0 ? 'bg-danger' : 'bg-accent-fill')}
          style={{ width: `${pct(eaten, t?.kcal)}%` }}
        />
      </div>
      <div className="mt-4 flex flex-col gap-3">
        <MacroBar label="Protéines" value={day.totals.protein_g} target={t?.protein_g ?? null} color="#4FC3F7" />
        <MacroBar label="Glucides" value={day.totals.carbs_g} target={t?.carbs_g ?? null} color="#FFB74D" />
        <MacroBar label="Lipides" value={day.totals.fat_g} target={t?.fat_g ?? null} color="#F06292" />
      </div>
      {!t && (
        <p className="mt-3 text-sm text-muted">
          Définissez vos objectifs dans{' '}
          <Link to="/profil/objectifs" className="text-accent underline">
            Profil › Objectifs
          </Link>
          .
        </p>
      )}
    </Card>
  );
}

interface MealSectionProps {
  meal: Meal;
  label: string;
  kcal: number;
  entries: DiaryEntry[];
  planned: PlannedSlot[];
  titleOf: (s: PlannedSlot) => string;
  onAdd: () => void;
  onEdit: (e: DiaryEntry) => void;
  onMenu: () => void;
}

function MealSection({ meal, label, kcal, entries, planned, titleOf, onAdd, onEdit, onMenu }: MealSectionProps) {
  return (
    <section
      className="rounded-2xl border border-divider bg-surface"
      aria-labelledby={`meal-${meal}`}
      data-testid={`journal-meal-${meal}`}
    >
      <header className="flex items-center gap-2 py-2 ps-4 pe-1">
        <h2 id={`meal-${meal}`} className="flex-1 text-base font-semibold">
          {label}
        </h2>
        <span className="tabular-nums text-muted" data-testid={`journal-meal-total-${meal}`}>
          {formatKcal(kcal)}
        </span>
        <button
          type="button"
          onClick={onMenu}
          aria-label={`Options : ${label.toLowerCase()}`}
          data-testid={`journal-menu-${meal}`}
          className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted active:bg-surface2"
        >
          <IconMore />
        </button>
      </header>
      {entries.length > 0 && (
        <ul className="border-t border-divider">
          {entries.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                data-testid="journal-entry"
                onClick={() => onEdit(e)}
                className="flex min-h-touch-lg w-full items-center gap-3 px-4 py-2 text-start active:bg-surface2"
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{e.name}</span>
                  {e.origin !== 'quick' && (
                    <span className="text-sm tabular-nums text-muted">{formatGrams(e.quantity_g)}</span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">{formatKcal(e.kcal)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <PlannedMealSlots slots={planned} titleOf={titleOf} />
      <button
        type="button"
        onClick={onAdd}
        data-testid={`journal-add-${meal}`}
        aria-label={`Ajouter : ${label.toLowerCase()}`}
        className="flex min-h-touch w-full items-center gap-2 rounded-b-2xl border-t border-divider px-4 font-semibold text-accent active:bg-surface2"
      >
        <IconPlus size={20} /> Ajouter
      </button>
    </section>
  );
}

function WaterSection({ day }: { day: DiaryDay }) {
  const toast = useToast();
  const add = useAddWater();
  const del = useDeleteWater();
  const target = day.targets?.water_ml ?? null;
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });

  return (
    <section className="rounded-2xl border border-divider bg-surface p-4" aria-labelledby="water-title">
      <header className="flex items-center gap-2">
        <IconDrop className="text-water" />
        <h2 id="water-title" className="flex-1 text-base font-semibold">
          Eau
        </h2>
        <span className="tabular-nums text-muted" data-testid="journal-water-total">
          <span className="font-semibold text-text">{formatMl(day.totals.water_ml)}</span>
          {target ? ` / ${formatMl(target)}` : ''}
        </span>
      </header>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        <div className="h-full rounded-full bg-water" style={{ width: `${pct(day.totals.water_ml, target)}%` }} />
      </div>
      <div className="mt-3 flex gap-2">
        {[250, 500].map((ml) => (
          <button
            key={ml}
            type="button"
            onClick={() => add.mutate({ date: day.date, ml }, { onError })}
            aria-label={`Ajouter ${ml} ml d’eau`}
            className="min-h-touch flex-1 rounded-xl border border-water/40 bg-water/10 font-semibold text-water active:bg-water/20 disabled:opacity-60"
          >
            +{ml}&nbsp;ml
          </button>
        ))}
      </div>
      {day.water.length > 0 && (
        <ul className="mt-2">
          {day.water.map((w) => (
            <li key={w.id} className="flex items-center gap-2 border-t border-divider ps-1">
              <span className="flex-1 tabular-nums">{formatMl(w.ml)}</span>
              <span className="text-sm text-muted">{formatTime(w.created_at)}</span>
              <button
                type="button"
                disabled={isPendingWater(w)}
                onClick={() => del.mutate({ id: w.id, date: day.date, ml: w.ml }, { onError })}
                aria-label={`Supprimer ${formatMl(w.ml)} d’eau`}
                className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted active:bg-surface2 disabled:opacity-40"
              >
                <IconTrash size={20} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
