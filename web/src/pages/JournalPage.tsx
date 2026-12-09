import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { DiaryDay, DiaryEntry, MealKey, MealShortcut, MealSuggestionSource } from '@shared/types';
import { useCopyDiary, useMealShortcuts } from '../api/nutritionPlus';
import { useMealLabel } from '../lib/meals';
import { isPendingWater, useAddWater, useDeleteWater, useDiaryDay } from '../api/diary';
import { errorMessage } from '../api/client';
import { BottomSheet, Button, Card, ErrorState, MacroBar, PageSpinner, useToast, useWideLayout } from '../components';
import { IconChevronRight, IconPlus, IconTrash } from '../components/icons';
import { IconDrop, IconMore, MoreOptions } from '../components/food';
import { PlannedMealSlots, usePlannedSlots } from '../components/batch/PlannedSlots';
import type { PlannedSlot } from '../api/batch';
import { IconPot } from '../components/icons';
import { cn } from '../lib/cn';
import {
  addDaysISO,
  dateFormat,
  formatKcal,
  formatList,
  formatMass,
  formatQuantity,
  formatQuantityValue,
  formatTime,
  parseISODate,
  todayISO,
} from '../lib/format';
import { pct } from '../lib/nutrition';
import { useComfort, usePreferences } from '../lib/preferences';
import { useBreakpoint } from '../lib/useBreakpoint';
import { displayUnit } from '../lib/units';
import { DateNav } from './journal/DateNav';
import { EntrySheet } from './journal/EntrySheet';
import { DayCopySheet, MealMenuSheet, maxCopyDate } from './journal/MealMenuSheet';

const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date du journal lue dans l'URL (?date=) pour la conserver au retour de la page d'ajout. */
export function useJournalDate(): [string, (d: string) => void] {
  const [params, setParams] = useSearchParams();
  const raw = params.get('date');
  const date = raw && ISO_RE.test(raw) ? raw : todayISO();
  const setDate = (d: string) => setParams(d === todayISO() ? {} : { date: d }, { replace: true });
  return [date, setDate];
}

/**
 * Journal du jour. Mobile et tablette : une colonne (résumé, repas, eau). PC : repas à gauche, résumé du jour,
 * eau et liens à droite. Repas affichés : ceux activés dans les préférences (prises supplémentaires comprises)
 * et tout repas qui a des entrées ou un repas prévu ce jour-là.
 */
export function JournalPage() {
  const { t } = useTranslation('journal');
  const mealName = useMealLabel();
  const [date, setDate] = useJournalDate();
  const day = useDiaryDay(date);
  const { planned, titleOf } = usePlannedSlots(date);
  const navigate = useNavigate();
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [menuMeal, setMenuMeal] = useState<MealKey | null>(null);
  const [copyingDay, setCopyingDay] = useState(false);
  const [suggested, setSuggested] = useState<{ meal: MealKey; source: MealSuggestionSource; usual: boolean } | null>(null);
  // Raccourcis des repas vides (« comme hier », repas habituel) : jusqu'à J+7, comme la copie.
  const shortcuts = useMealShortcuts(date, date <= maxCopyDate());
  const desktop = useBreakpoint() === 'desktop';
  useWideLayout();

  const openAdd = (meal: MealKey) => navigate(`/journal/ajouter?date=${date}&repas=${meal}`);

  const content = () => {
    if (!day.data) return null;
    const data = day.data;
    const used = [...data.entries.map((e) => e.meal), ...planned.map((s) => s.meal)];
    const meals = mealName.journal(used);
    const mealList = (
      <div className="flex flex-col gap-4" data-testid="journal-meals">
        {meals.map((m) => (
          <MealSection
            key={m.key}
            meal={m.key}
            label={m.label}
            kcal={data.byMeal[m.key]?.kcal ?? data.entries.filter((e) => e.meal === m.key).reduce((a, e) => a + e.kcal, 0)}
            entries={data.entries.filter((e) => e.meal === m.key)}
            planned={planned.filter((s) => s.meal === m.key)}
            titleOf={titleOf}
            onAdd={() => openAdd(m.key)}
            onEdit={setEditing}
            onMenu={() => setMenuMeal(m.key)}
            date={date}
            shortcut={shortcuts.data?.date === date ? shortcuts.data.meals[m.key] : undefined}
            onShortcut={(source, usual) => setSuggested({ meal: m.key, source, usual })}
          />
        ))}
      </div>
    );
    const side = (
      <>
        <WaterSection day={data} />
        <MoreOptions testId="journal-more">
          <JournalLinks date={date} onCopyDay={() => setCopyingDay(true)} />
        </MoreOptions>
      </>
    );
    if (desktop) {
      return (
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(320px,400px)] items-start gap-6">
          {mealList}
          <aside className="sticky top-20 flex flex-col gap-4" aria-label={t('day.summaryTitle')}>
            <DaySummary day={data} />
            {side}
          </aside>
        </div>
      );
    }
    return (
      <>
        <DaySummary day={data} />
        {mealList}
        {side}
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4 pb-4">
      <header className="sticky top-safe z-20 -mx-4 bg-bg/90 px-2 py-1 backdrop-blur sm:-mx-6 sm:px-4">
        <h1 className="sr-only">{t('title')}</h1>
        <div className="mx-auto max-w-xl">
          <DateNav date={date} onChange={setDate} />
        </div>
      </header>

      {day.isPending ? (
        <PageSpinner />
      ) : day.isError ? (
        <ErrorState error={day.error} onRetry={() => void day.refetch()} />
      ) : (
        content()
      )}

      <EntrySheet entry={editing} onClose={() => setEditing(null)} />
      <MealMenuSheet
        meal={menuMeal}
        date={date}
        entries={day.data?.entries.filter((e) => e.meal === menuMeal) ?? []}
        onClose={() => setMenuMeal(null)}
      />
      <DayCopySheet open={copyingDay} date={date} count={day.data?.entries.length ?? 0} onClose={() => setCopyingDay(false)} />
      <ShortcutSheet suggestion={suggested} date={date} onClose={() => setSuggested(null)} />
    </div>
  );
}

function JournalLinks({ date, onCopyDay }: { date: string; onCopyDay: () => void }) {
  const { t } = useTranslation('journal');
  const prefs = usePreferences();
  return (
    <>
      <button
        type="button"
        onClick={onCopyDay}
        className="flex min-h-touch-lg items-center justify-between gap-3 rounded-2xl border border-divider bg-surface px-4 text-start font-semibold hover:bg-surface2 active:bg-surface2"
        data-testid="journal-copy-day"
      >
        {t('dayCopy.open')}
        <IconChevronRight className="shrink-0 text-muted" />
      </button>
      {prefs.fasting && (
        <Link
          to="/jeune"
          className="flex min-h-touch-lg items-center justify-between gap-3 rounded-2xl border border-divider bg-surface px-4 font-semibold hover:bg-surface2 active:bg-surface2"
          data-testid="journal-fasting-link"
        >
          {t('fasting.title')}
          <IconChevronRight className="shrink-0 text-muted" />
        </Link>
      )}
      <Link
        to={`/journal/${date}/details`}
        className="flex min-h-touch-lg items-center justify-between gap-3 rounded-2xl border border-divider bg-surface px-4 font-semibold hover:bg-surface2 active:bg-surface2"
        data-testid="journal-details-link"
      >
        {t('links.details')}
        <IconChevronRight className="shrink-0 text-muted" />
      </Link>
      <Link
        to="/nutrition/batch"
        data-testid="batch-entry"
        className="flex min-h-[64px] items-center gap-3 rounded-2xl border border-accent/30 bg-surface px-4 py-3 hover:bg-surface2 active:bg-surface2"
      >
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent">
          <IconPot size={22} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{t('links.batchTitle')}</span>
          <span className="block text-sm text-muted">{t('links.batchText')}</span>
        </span>
        <IconChevronRight className="shrink-0 text-muted" />
      </Link>
    </>
  );
}

function DaySummary({ day }: { day: DiaryDay }) {
  const { t } = useTranslation(['journal', 'common']);
  const targets = day.targets;
  const eaten = day.totals.kcal;
  const remaining = targets ? targets.kcal - eaten : null;
  const unit = displayUnit('energy');
  const energy = (kcal: number) => formatQuantityValue('energy', kcal, 0);
  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-muted">{t('day.consumed')}</p>
          <p className="text-4xl font-bold tabular-nums" data-testid="journal-day-kcal">
            {energy(eaten)}
            <span className="ms-1 text-base font-medium text-muted">
              {targets ? t('day.ofTarget', { target: energy(targets.kcal), unit }) : unit}
            </span>
          </p>
        </div>
        {remaining !== null && (
          <p className={cn('text-end text-sm', remaining < 0 ? 'text-danger' : 'text-muted')} data-testid="journal-day-remaining">
            <span className="block text-lg font-semibold tabular-nums">{formatKcal(Math.abs(remaining))}</span>
            {remaining < 0 ? t('day.over') : t('day.remaining')}
          </p>
        )}
      </div>
      <div
        className="mt-3 h-2 overflow-hidden rounded-full bg-surface2"
        role="progressbar"
        aria-label={t('day.energyAria')}
        aria-valuemin={0}
        aria-valuemax={targets?.kcal}
        aria-valuenow={Math.round(eaten)}
        aria-valuetext={targets ? t('day.energyValue', { value: formatKcal(eaten), target: formatKcal(targets.kcal) }) : formatKcal(eaten)}
      >
        <div
          className={cn('h-full rounded-full', remaining !== null && remaining < 0 ? 'bg-danger' : 'bg-accent')}
          style={{ width: `${pct(eaten, targets?.kcal)}%` }}
        />
      </div>
      <MoreOptions testId="journal-macros" className="mt-4">
        <div className="mt-4 flex flex-col gap-3">
          <MacroBar label={t('common:macros.protein')} value={day.totals.protein_g} target={targets?.protein_g ?? null} tone="protein" />
          <MacroBar label={t('common:macros.carbs')} value={day.totals.carbs_g} target={targets?.carbs_g ?? null} tone="carbs" />
          <MacroBar label={t('common:macros.fat')} value={day.totals.fat_g} target={targets?.fat_g ?? null} tone="fat" />
        </div>
      </MoreOptions>
      {!targets && (
        <p className="mt-3 text-sm text-muted">
          {t('day.noTargets')}{' '}
          <Link to="/profil/objectifs" className="inline-flex min-h-touch items-center font-semibold text-accent underline">
            {t('day.setTargets')}
          </Link>
        </p>
      )}
    </Card>
  );
}

interface MealSectionProps {
  meal: MealKey;
  label: string;
  kcal: number;
  entries: DiaryEntry[];
  planned: PlannedSlot[];
  titleOf: (s: PlannedSlot) => string;
  onAdd: () => void;
  onEdit: (e: DiaryEntry) => void;
  onMenu: () => void;
  date: string;
  shortcut?: MealShortcut;
  onShortcut: (source: MealSuggestionSource, usual: boolean) => void;
}

function MealSection(props: MealSectionProps) {
  const { meal, label, kcal, entries, planned, titleOf, onAdd, onEdit, onMenu, date, shortcut, onShortcut } = props;
  const { t } = useTranslation('journal');
  const comfort = useComfort();
  return (
    <section
      className="rounded-2xl border border-divider bg-surface"
      aria-labelledby={`meal-${meal}`}
      data-testid={`journal-meal-${meal}`}
    >
      <header className="flex flex-wrap items-center gap-x-2 py-2 ps-4 pe-1">
        <h2 id={`meal-${meal}`} className="min-w-[min(7rem,100%)] flex-1 break-words text-base font-semibold">
          {label}
        </h2>
        <span className="shrink-0 tabular-nums text-muted" data-testid={`journal-meal-total-${meal}`}>
          {formatKcal(kcal)}
        </span>
        <button
          type="button"
          onClick={onMenu}
          aria-label={t('meal.options', { meal: label })}
          data-testid={`journal-menu-${meal}`}
          className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2"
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
                className="flex min-h-touch-lg w-full flex-wrap items-center gap-x-3 px-4 py-2 text-start hover:bg-surface2 active:bg-surface2"
              >
                <span className="flex min-w-[min(7rem,100%)] flex-1 flex-col">
                  <span className="break-words">{e.name}</span>
                  {e.origin !== 'quick' && <span className="text-sm tabular-nums text-muted">{formatMass(e.quantity_g)}</span>}
                </span>
                <span className="shrink-0 tabular-nums">{formatKcal(e.kcal)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <PlannedMealSlots slots={planned} titleOf={titleOf} />
      {entries.length === 0 && shortcut && <ShortcutButtons meal={meal} date={date} shortcut={shortcut} onPick={onShortcut} />}
      <button
        type="button"
        onClick={onAdd}
        data-testid={`journal-add-${meal}`}
        aria-label={t('meal.addAria', { meal: label })}
        className={cn(
          'flex w-full items-center gap-2 rounded-b-2xl border-t border-divider px-4 font-semibold text-accent hover:bg-surface2 active:bg-surface2',
          comfort ? 'min-h-touch-lg justify-center text-lg' : 'min-h-touch',
        )}
      >
        <IconPlus size={20} /> {t('meal.add')}
      </button>
    </section>
  );
}

function WaterSection({ day }: { day: DiaryDay }) {
  const { t } = useTranslation('journal');
  const toast = useToast();
  const add = useAddWater();
  const del = useDeleteWater();
  const target = day.targets?.water_ml ?? null;
  const onError = (e: unknown) => toast.show(errorMessage(e), { variant: 'error' });

  return (
    <section className="rounded-2xl border border-divider bg-surface p-4" aria-labelledby="water-title" data-testid="journal-water">
      <header className="flex flex-wrap items-center gap-2">
        <IconDrop className="text-water" />
        <h2 id="water-title" className="flex-1 text-base font-semibold">
          {t('water.title')}
        </h2>
        <span className="tabular-nums text-muted" data-testid="journal-water-total">
          <span className="font-semibold text-text">{formatQuantity('volume', day.totals.water_ml)}</span>
          {target ? ` / ${formatQuantity('volume', target)}` : ''}
        </span>
      </header>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        <div className="h-full rounded-full bg-water" style={{ width: `${pct(day.totals.water_ml, target)}%` }} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {[250, 500].map((ml) => (
          <button
            key={ml}
            type="button"
            onClick={() => add.mutate({ date: day.date, ml }, { onError })}
            aria-label={t('water.addAria', { amount: formatQuantity('volume', ml) })}
            data-testid={`journal-water-add-${ml}`}
            className="min-h-touch-lg rounded-xl border border-water/40 bg-water/10 px-2 font-semibold text-water hover:bg-water/20 active:bg-water/20 disabled:opacity-60"
          >
            +{formatQuantity('volume', ml)}
          </button>
        ))}
      </div>
      {day.water.length > 0 && (
        <MoreOptions testId="journal-water-list" className="mt-3">
          <ul className="mt-2" aria-label={t('water.listAria')}>
            {day.water.map((w) => (
              <li key={w.id} className="flex items-center gap-2 border-t border-divider ps-1">
                <span className="flex-1 tabular-nums">{formatQuantity('volume', w.ml)}</span>
                <span className="text-sm text-muted">{formatTime(w.created_at)}</span>
                <button
                  type="button"
                  disabled={isPendingWater(w)}
                  onClick={() => del.mutate({ id: w.id, date: day.date, ml: w.ml }, { onError })}
                  aria-label={t('water.removeAria', { amount: formatQuantity('volume', w.ml), time: formatTime(w.created_at) })}
                  className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2 disabled:opacity-40"
                >
                  <IconTrash size={20} />
                </button>
              </li>
            ))}
          </ul>
        </MoreOptions>
      )}
    </section>
  );
}

/** Libellé d'un jour source : « hier » ou le nom du jour (« mardi »). */
function useSourceDay() {
  const { t } = useTranslation('journal');
  return (sourceDate: string, date: string) =>
    sourceDate === addDaysISO(date, -1) ? t('shortcuts.yesterday') : dateFormat({ weekday: 'long' }).format(parseISODate(sourceDate));
}

interface ShortcutButtonsProps {
  meal: MealKey;
  date: string;
  shortcut: MealShortcut;
  onPick: (source: MealSuggestionSource, usual: boolean) => void;
}

/** Raccourcis d'un repas vide : « Comme hier / Comme mardi », et le repas habituel (calcul serveur, sans IA). */
function ShortcutButtons({ meal, date, shortcut, onPick }: ShortcutButtonsProps) {
  const { t } = useTranslation('journal');
  const day = useSourceDay();
  const { previous, usual } = shortcut;
  const showUsual = usual !== null && (previous === null || previous.date !== usual.date);
  return (
    <div className="flex flex-wrap gap-2 border-t border-divider px-4 py-2" data-testid={`journal-shortcuts-${meal}`}>
      {previous && (
        <button
          type="button"
          onClick={() => onPick(previous, false)}
          data-testid={`journal-shortcut-previous-${meal}`}
          className="min-h-touch rounded-full border border-accent/40 bg-accent/10 px-4 text-sm font-semibold text-accent hover:bg-accent/20 active:bg-accent/20"
        >
          {t('shortcuts.like', { day: day(previous.date, date) })}
        </button>
      )}
      {showUsual && usual && (
        <button
          type="button"
          onClick={() => onPick(usual, true)}
          data-testid={`journal-shortcut-usual-${meal}`}
          className="min-h-touch rounded-full border border-border bg-surface2 px-4 text-sm font-semibold hover:bg-surface active:bg-surface"
        >
          {t('shortcuts.usual')}
        </button>
      )}
    </div>
  );
}

/** Confirmation d'un raccourci : ce qui sera copié (aliments, énergie), un seul geste pour valider. */
function ShortcutSheet({
  suggestion,
  date,
  onClose,
}: {
  suggestion: { meal: MealKey; source: MealSuggestionSource; usual: boolean } | null;
  date: string;
  onClose: () => void;
}) {
  const { t } = useTranslation('journal');
  const mealName = useMealLabel();
  const toast = useToast();
  const copy = useCopyDiary();
  const day = useSourceDay();
  const s = suggestion;
  const confirm = () => {
    if (!s) return;
    copy.mutate(
      { from_date: s.source.date, from_meal: s.source.meal, to_date: date, to_meal: s.meal },
      {
        onSuccess: ({ created }) => {
          toast.show(t('shortcuts.done', { count: created.length, meal: mealName(s.meal) }), { variant: 'success' });
          onClose();
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };
  return (
    <BottomSheet
      open={s !== null}
      onClose={onClose}
      title={s ? (s.usual ? t('shortcuts.usualTitle', { meal: mealName(s.meal) }) : t('shortcuts.like', { day: day(s.source.date, date) })) : ''}
    >
      {s && (
        <div className="flex flex-col gap-4 pb-3" data-testid="shortcut-sheet">
          <p>
            {t('shortcuts.summary', {
              count: s.source.count,
              kcal: formatKcal(s.source.kcal),
              day: day(s.source.date, date),
            })}
          </p>
          <p className="text-sm text-muted">{formatList(s.source.names)}</p>
          <Button size="lg" block onClick={confirm} loading={copy.isPending} data-testid="shortcut-confirm">
            {t('shortcuts.confirm', { count: s.source.count })}
          </Button>
        </div>
      )}
    </BottomSheet>
  );
}
