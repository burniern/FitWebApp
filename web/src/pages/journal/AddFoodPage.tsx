import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { Meal } from '@shared/types';
import { useToast } from '../../components';
import { AiUnavailablePanel, useAiFeature, type AiAlternative } from '../../components/AiFeature';
import { IconClose, IconJournal } from '../../components/icons';
import { IconBarcode, IconCamera, IconSearch, IconStar } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatRelativeDay, todayISO } from '../../lib/format';
import { isMeal, mealForTime, mealLabel, toMealLabel } from '../../lib/nutrition';
import { FavoritesTab } from './FavoritesTab';
import { ManualTab, type ManualPrefill } from './ManualTab';
import { PhotoTab } from './PhotoTab';
import { ScanTab } from './ScanTab';
import { SearchTab } from './SearchTab';

export type AddTab = 'search' | 'scan' | 'photo' | 'manual' | 'favorites';

/** Onglets : l'assistant photo (IA, facultatif) en dernier. */
export const ADD_TABS: ReadonlyArray<{ id: AddTab; label: string; icon: ReactNode }> = [
  { id: 'search', label: 'Rechercher', icon: <IconSearch size={22} /> },
  { id: 'scan', label: 'Scanner', icon: <IconBarcode size={22} /> },
  { id: 'manual', label: 'Manuel', icon: <IconJournal size={22} /> },
  { id: 'favorites', label: 'Favoris', icon: <IconStar size={22} /> },
  { id: 'photo', label: 'Photo', icon: <IconCamera size={22} /> },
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

/** Page plein écran d'ajout d'aliments : Rechercher · Scanner · Manuel · Favoris · Photo (IA). */
export function AddFoodPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const photoAi = useAiFeature('photo');
  const rawDate = params.get('date');
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayISO();
  const rawMeal = params.get('repas');
  const meal: Meal = isMeal(rawMeal) ? rawMeal : mealForTime();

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

  // Onglet Photo : jamais pendant le chargement de la capacité IA, masqué si l'IA est coupée/non configurée,
  // visible mais atténué (avec alternatives) si le quota, le budget ou l'e-mail non vérifié l'empêchent.
  const showPhoto = photoAi.visibility === 'available' || photoAi.visibility === 'unavailable';
  const photoDisabled = photoAi.visibility === 'unavailable';
  const tabs = ADD_TABS.filter((t) => t.id !== 'photo' || showPhoto);
  const activeTab: AddTab = tab === 'photo' && !showPhoto ? 'search' : tab;

  const alternatives: AiAlternative[] = [
    { kind: 'search', label: 'Rechercher un aliment', icon: <IconSearch size={20} />, onSelect: () => setTab('search') },
    { kind: 'scan', label: 'Scanner un code-barres', icon: <IconBarcode size={20} />, onSelect: () => setTab('scan') },
    { kind: 'manual', label: 'Saisir à la main', icon: <IconJournal size={20} />, onSelect: () => setTab('manual') },
    { kind: 'favorites', label: 'Choisir un repas favori', icon: <IconStar size={20} />, onSelect: () => setTab('favorites') },
  ];

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-lg flex-col">
      <header className="pt-safe sticky top-0 z-20 bg-bg/95 backdrop-blur">
        <div className="flex min-h-touch-lg items-center gap-1 px-2">
          <button
            type="button"
            onClick={close}
            aria-label="Fermer"
            data-testid="add-close"
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full active:bg-surface2"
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
        <div role="tablist" aria-label="Mode d’ajout" className="flex border-b border-divider px-1">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              aria-description={t.id === 'photo' && photoDisabled ? 'Indisponible pour le moment' : undefined}
              data-testid={`add-tab-${t.id}`}
              data-disabled={t.id === 'photo' && photoDisabled ? 'true' : undefined}
              onClick={() => setTab(t.id)}
              className={cn(
                'flex min-h-touch-lg flex-1 flex-col items-center justify-center gap-0.5 border-b-2 text-xs font-semibold',
                activeTab === t.id ? 'border-accent text-accent' : 'border-transparent text-muted active:text-text',
                t.id === 'photo' && photoDisabled && 'opacity-50',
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
          {activeTab === 'search' && <SearchTab ctx={ctx} onManual={(name) => goManual({ name })} />}
          {activeTab === 'scan' && <ScanTab ctx={ctx} onCreate={(barcode) => goManual({ barcode, saveAsFood: true })} />}
          {activeTab === 'photo' &&
            (photoDisabled ? (
              <AiUnavailablePanel state={photoAi} alternatives={alternatives} />
            ) : (
              <PhotoTab ctx={ctx} ai={photoAi} />
            ))}
          {activeTab === 'manual' && <ManualTab key={JSON.stringify(manualPrefill)} ctx={ctx} prefill={manualPrefill} />}
          {activeTab === 'favorites' && <FavoritesTab ctx={ctx} />}
        </div>
      </main>
    </div>
  );
}
