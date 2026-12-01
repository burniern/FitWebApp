import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Meal } from '@shared/types';
import { useHealth } from '../../api/hooks';
import { useToast } from '../../components';
import { IconClose, IconJournal } from '../../components/icons';
import { IconBarcode, IconCamera, IconSearch, IconStar } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatRelativeDay, todayISO } from '../../lib/format';
import { defaultMealForHour, isMeal, mealLabel, toMealLabel } from '../../lib/nutrition';
import { FavoritesTab } from './FavoritesTab';
import { ManualTab, type ManualPrefill } from './ManualTab';
import { PhotoTab } from './PhotoTab';
import { ScanTab } from './ScanTab';
import { SearchTab } from './SearchTab';

export type AddTab = 'search' | 'scan' | 'photo' | 'manual' | 'favorites';

const TABS: ReadonlyArray<{ id: AddTab; label: string; icon: ReactNode }> = [
  { id: 'search', label: 'Rechercher', icon: <IconSearch size={22} /> },
  { id: 'scan', label: 'Scanner', icon: <IconBarcode size={22} /> },
  { id: 'photo', label: 'Photo', icon: <IconCamera size={22} /> },
  { id: 'manual', label: 'Manuel', icon: <IconJournal size={22} /> },
  { id: 'favorites', label: 'Favoris', icon: <IconStar size={22} /> },
];

/** Contexte commun aux onglets d'ajout. */
export interface AddContext {
  date: string;
  meal: Meal;
  /** À appeler après un ajout réussi : retour au journal + toast. */
  done: (message: string) => void;
}

export function journalPath(date: string): string {
  return date === todayISO() ? '/journal' : `/journal?date=${date}`;
}

/** Page plein écran d'ajout d'aliments : Rechercher · Scanner · Photo · Manuel · Favoris. */
export function AddFoodPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const health = useHealth();
  const rawDate = params.get('date');
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayISO();
  const rawMeal = params.get('repas');
  const meal: Meal = isMeal(rawMeal) ? rawMeal : defaultMealForHour(new Date().getHours());
  const aiEnabled = health.data?.aiEnabled !== false;

  const [tab, setTab] = useState<AddTab>('search');
  const [manualPrefill, setManualPrefill] = useState<ManualPrefill | null>(null);

  const close = () => navigate(journalPath(date), { replace: true });
  const done = useCallback(
    (message: string) => {
      toast.show(message, { variant: 'success' });
      navigate(journalPath(date), { replace: true });
    },
    [toast, navigate, date],
  );
  const ctx: AddContext = { date, meal, done };

  const goManual = (prefill: ManualPrefill) => {
    setManualPrefill(prefill);
    setTab('manual');
  };

  const tabs = TABS.filter((t) => t.id !== 'photo' || aiEnabled);

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-lg flex-col">
      <header className="pt-safe sticky top-0 z-20 bg-bg/95 backdrop-blur">
        <div className="flex min-h-[56px] items-center gap-1 px-2">
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            data-testid="add-close"
            className="flex h-12 w-12 items-center justify-center rounded-full active:bg-surface2"
          >
            <IconClose />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-bold first-letter:uppercase">Ajouter {toMealLabel(meal)}</h1>
            <p className="truncate text-sm text-muted first-letter:uppercase">
              {mealLabel(meal)} · {formatRelativeDay(date)}
            </p>
          </div>
        </div>
        <div role="tablist" aria-label="Mode d’ajout" className="flex border-b border-border/60 px-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              data-testid={`add-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={cn(
                'flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 border-b-2 text-xs font-semibold',
                tab === t.id ? 'border-accent text-accent' : 'border-transparent text-muted active:text-text',
              )}
            >
              {t.icon}
              {t.label}
            </button>
          ))}
        </div>
      </header>
      <main className="pb-safe flex-1 px-4 pt-3">
        <div className="pb-6">
          {tab === 'search' && <SearchTab ctx={ctx} onManual={(name) => goManual({ name })} />}
          {tab === 'scan' && <ScanTab ctx={ctx} onCreate={(barcode) => goManual({ barcode, saveAsFood: true })} />}
          {tab === 'photo' && <PhotoTab ctx={ctx} />}
          {tab === 'manual' && <ManualTab key={JSON.stringify(manualPrefill)} ctx={ctx} prefill={manualPrefill} />}
          {tab === 'favorites' && <FavoritesTab ctx={ctx} />}
        </div>
      </main>
    </div>
  );
}
