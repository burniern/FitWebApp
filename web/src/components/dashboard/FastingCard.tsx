import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { fastProgress } from '@shared/nutritionPlus';
import { usePreferences } from '../../lib/preferences';
import { useFastController, useNow } from '../../pages/nutrition/useFastController';
import { clock } from '../../pages/nutrition/FastingPage';
import { IconChevronRight } from '../icons';

/** Carte « Jeûne » de l'écran Aujourd'hui : affichée seulement si la fonction est activée dans les préférences. */
export function FastingCard() {
  const prefs = usePreferences();
  if (!prefs.fasting) return null;
  return <FastingCardContent />;
}

function FastingCardContent() {
  const { t } = useTranslation('journal');
  const ctl = useFastController(true);
  const f = ctl.current;
  const now = useNow(1000, f !== null);
  const p = f ? fastProgress(f.started_at, f.target_minutes, now) : null;
  return (
    <Link
      to="/jeune"
      data-testid="today-fasting"
      className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-divider bg-surface p-4 hover:bg-surface2 active:bg-surface2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{t('fasting.title')}</span>
        {f && p ? (
          <>
            <span className="block text-2xl font-bold tabular-nums">{clock(p.elapsedMinutes)}</span>
            <span className="mt-2 block h-2 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
              <span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round(p.ratio * 100)}%` }} />
            </span>
            <span className="mt-1 block text-sm text-muted">{p.reached ? t('fasting.reached') : t('fasting.inProgress')}</span>
          </>
        ) : (
          <span className="block text-sm text-muted">{t('fasting.cardIdle')}</span>
        )}
      </span>
      <IconChevronRight className="shrink-0 text-muted" />
    </Link>
  );
}
