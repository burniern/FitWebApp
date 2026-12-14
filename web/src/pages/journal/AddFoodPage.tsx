import { useCallback, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MealKey } from '@shared/types';
import { useToast } from '../../components';
import { AiUnavailablePanel, useAiFeature, type AiAlternative } from '../../components/AiFeature';
import { IconClose, IconJournal, IconSliders } from '../../components/icons';
import { IconBarcode, IconCamera, IconSearch, IconStar } from '../../components/food';
import { cn } from '../../lib/cn';
import { formatRelativeDay, todayISO } from '../../lib/format';
import { isMealKey, mealForTime, mealLabel, toMealLabel } from '../../lib/nutrition';
import { useComfort, usePreferences } from '../../lib/preferences';
import { FavoritesTab } from './FavoritesTab';
import { ManualTab, type ManualPrefill } from './ManualTab';
import { PhotoTab } from './PhotoTab';
import { ScanTab } from './ScanTab';
import { SearchTab } from './SearchTab';

export type AddTab = 'search' | 'scan' | 'photo' | 'manual' | 'favorites';
type TabId = AddTab | 'more';

/** Onglets : l'assistant photo (IA, facultatif) en dernier. */
export const ADD_TABS: ReadonlyArray<{ id: AddTab; icon: ReactNode }> = [
  { id: 'search', icon: <IconSearch size={22} /> },
  { id: 'scan', icon: <IconBarcode size={22} /> },
  { id: 'manual', icon: <IconJournal size={22} /> },
  { id: 'favorites', icon: <IconStar size={22} /> },
  { id: 'photo', icon: <IconCamera size={22} /> },
];
/** Mode « grand confort » : trois façons d'ajouter, le reste derrière « Plus ». */
const COMFORT_TABS: readonly AddTab[] = ['search', 'scan', 'manual'];

/** Contexte commun aux onglets d'ajout. */
export interface AddContext {
  date: string;
  meal: MealKey;
  /** À appeler après un ajout réussi : retour au journal + toast. */
  done: (message: string) => void;
}

export function journalPath(date: string): string {
  return date === todayISO() ? '/journal' : `/journal?date=${date}`;
}

/** Page plein écran d'ajout d'aliments : Rechercher · Scanner · Manuel · Favoris · Photo (IA, facultative). */
export function AddFoodPage() {
  const { t } = useTranslation('journal');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const comfort = useComfort();
  usePreferences(); // noms de repas à jour
  const photoAi = useAiFeature('photo');
  const rawDate = params.get('date');
  const date = rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayISO();
  const rawMeal = params.get('repas');
  const meal: MealKey = isMealKey(rawMeal) ? rawMeal : mealForTime();

  // Saisie vocale (phase 22) : recherche et quantité préremplies (`?q=…&quantite=…`), toujours confirmées ici.
  const initialQuery = (params.get('q') ?? '').slice(0, 80);
  const rawQty = Number(params.get('quantite'));
  const initialQuantity = Number.isFinite(rawQty) && rawQty > 0 && rawQty <= 5000 ? rawQty : undefined;
  const [tab, setTab] = useState<TabId>('search');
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
  const available = ADD_TABS.filter((x) => x.id !== 'photo' || showPhoto);
  const activeTab: TabId = tab === 'photo' && !showPhoto ? 'search' : tab;
  const visibleTabs: Array<{ id: TabId; icon: ReactNode }> = comfort
    ? [...available.filter((x) => COMFORT_TABS.includes(x.id)), { id: 'more', icon: <IconSliders size={22} /> }]
    : available;
  const selectedTab: TabId = comfort && !COMFORT_TABS.includes(activeTab as AddTab) ? 'more' : activeTab;

  const alternatives: AiAlternative[] = [
    { kind: 'search', label: t('add.alternatives.search'), icon: <IconSearch size={20} />, onSelect: () => setTab('search') },
    { kind: 'scan', label: t('add.alternatives.scan'), icon: <IconBarcode size={20} />, onSelect: () => setTab('scan') },
    { kind: 'manual', label: t('add.alternatives.manual'), icon: <IconJournal size={20} />, onSelect: () => setTab('manual') },
    { kind: 'favorites', label: t('add.alternatives.favorites'), icon: <IconStar size={20} />, onSelect: () => setTab('favorites') },
  ];

  return (
    <div className="mx-auto flex min-h-[100dvh] max-w-2xl flex-col">
      <header className="pt-safe sticky top-0 z-20 bg-bg/95 backdrop-blur">
        <div className="flex min-h-touch-lg items-center gap-1 px-2">
          <button
            type="button"
            onClick={close}
            aria-label={t('add.close')}
            data-testid="add-close"
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full hover:bg-surface2 active:bg-surface2"
          >
            <IconClose />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className={cn('text-xl font-bold first-letter:uppercase', !comfort && 'line-clamp-2')}>
              {t('add.title', { into: toMealLabel(meal) })}
            </h1>
            <p className={cn('text-sm text-muted first-letter:uppercase', !comfort && 'truncate')}>
              {t('add.subtitle', { meal: mealLabel(meal), day: formatRelativeDay(date) })}
            </p>
          </div>
        </div>
        <div role="tablist" aria-label={t('add.tablist')} className="flex border-b border-divider px-1">
          {visibleTabs.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={selectedTab === x.id}
              aria-description={x.id === 'photo' && photoDisabled ? t('add.unavailable') : undefined}
              data-testid={`add-tab-${x.id}`}
              data-disabled={x.id === 'photo' && photoDisabled ? 'true' : undefined}
              onClick={() => setTab(x.id)}
              className={cn(
                'flex min-h-touch-lg min-w-0 flex-1 flex-col items-center justify-center gap-0.5 border-b-2 px-0.5 text-xs font-semibold',
                selectedTab === x.id ? 'border-accent text-accent' : 'border-transparent text-muted hover:text-text active:text-text',
                x.id === 'photo' && photoDisabled && 'opacity-50',
              )}
            >
              {x.icon}
              <span className="max-w-full break-words text-center leading-tight">{t(`add.tabs.${x.id}`)}</span>
            </button>
          ))}
        </div>
      </header>
      <main className="pb-safe flex-1 px-4 pt-3">
        <div className="pb-6">
          {activeTab === 'more' && (
            <MoreModes
              modes={available.filter((x) => !COMFORT_TABS.includes(x.id))}
              photoDisabled={photoDisabled}
              onSelect={setTab}
            />
          )}
          {activeTab === 'search' && <SearchTab ctx={ctx} onManual={(name) => goManual({ name })} initialQuery={initialQuery} initialQuantity={initialQuantity} />}
          {activeTab === 'scan' && <ScanTab ctx={ctx} onCreate={(barcode) => goManual({ barcode, saveAsFood: true })} />}
          {activeTab === 'photo' &&
            (photoDisabled ? (
              <AiUnavailablePanel state={photoAi} alternatives={alternatives} />
            ) : (
              <PhotoTab ctx={ctx} ai={photoAi} onManual={() => setTab('manual')} />
            ))}
          {activeTab === 'manual' && <ManualTab key={JSON.stringify(manualPrefill)} ctx={ctx} prefill={manualPrefill} />}
          {activeTab === 'favorites' && <FavoritesTab ctx={ctx} />}
        </div>
      </main>
    </div>
  );
}

/** Mode confort : autres façons d'ajouter, en grands boutons. */
function MoreModes({
  modes,
  photoDisabled,
  onSelect,
}: {
  modes: ReadonlyArray<{ id: AddTab; icon: ReactNode }>;
  photoDisabled: boolean;
  onSelect: (tab: AddTab) => void;
}) {
  const { t } = useTranslation('journal');
  return (
    <div className="flex flex-col gap-3" data-testid="add-more">
      <h2 className="text-lg font-semibold">{t('add.moreTitle')}</h2>
      {modes.map((m) => (
        <button
          key={m.id}
          type="button"
          onClick={() => onSelect(m.id)}
          data-testid={`add-more-${m.id}`}
          className={cn(
            'flex min-h-touch-lg items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 text-start text-lg font-semibold hover:bg-surface2 active:bg-surface2',
            m.id === 'photo' && photoDisabled && 'opacity-60',
          )}
        >
          <span className="text-accent">{m.icon}</span>
          {t(`add.tabs.${m.id}`)}
        </button>
      ))}
    </div>
  );
}
