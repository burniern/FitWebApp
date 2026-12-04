import { useTranslation } from 'react-i18next';
import { cn } from '../../../lib/cn';
import { formatDuration } from '../../../lib/format';
import { useComfort } from '../../../lib/preferences';
import { restTimer, useRestRemaining, useRestTimerState } from '../../../lib/restTimer';

/** Barre flottante du minuteur de repos (bas d'écran, à portée du pouce). */
export function RestTimerBar() {
  const { t } = useTranslation(['training', 'common']);
  const state = useRestTimerState();
  const remaining = useRestRemaining();
  const comfort = useComfort();
  if (!state) return null;
  const pct = state.duration > 0 ? Math.min(100, Math.max(0, (remaining / state.duration) * 100)) : 0;
  const btn = 'flex h-12 min-w-[56px] items-center justify-center rounded-xl bg-surface2 px-2 font-semibold tabular-nums active:bg-border';
  return (
    <div
      role="timer"
      aria-live="off"
      aria-label={t('rest.timer')}
      data-testid="rest-timer"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-3 pt-2 backdrop-blur pb-safe"
    >
      <div className="mx-auto max-w-lg">
        <div className="h-1 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
          <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
        {/* Grand confort : décompte sur sa propre ligne, puis trois gros boutons (rien ne se chevauche, texte agrandi). */}
        <div className={cn('grid items-center gap-2 py-2', comfort ? 'grid-cols-3' : 'grid-cols-[auto_minmax(0,1fr)_auto_auto]')}>
          <div className={cn('min-w-0 text-center', comfort ? 'order-first col-span-3' : 'order-2')}>
            <span className={cn('block text-xs uppercase tracking-wide text-muted', comfort ? 'break-words' : 'truncate')}>
              {state.exerciseName ? t('rest.labelFor', { name: state.exerciseName }) : t('rest.label')}
            </span>
            <span className="block text-4xl font-bold leading-none tabular-nums text-accent" data-testid="rest-timer-remaining">
              {formatDuration(remaining)}
            </span>
          </div>
          <button type="button" onClick={() => restTimer.adjust(-15)} aria-label={t('rest.minus15Aria')} className={cn(btn, 'order-1')}>
            {t('rest.minus15')}
          </button>
          <button type="button" onClick={() => restTimer.adjust(15)} aria-label={t('rest.plus15Aria')} className={cn(btn, 'order-3')}>
            {t('rest.plus15')}
          </button>
          <button
            type="button"
            onClick={() => restTimer.skip()}
            data-testid="rest-timer-skip"
            className="order-4 flex h-12 items-center justify-center rounded-xl bg-accent-fill px-4 font-semibold text-on-accent active:bg-accent-fill/80"
          >
            {t('rest.skip')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Minuteur de repos en très gros (mode salle) : décompte, −15 s / +15 s, « Passer ». */
export function BigRestTimer({ className }: { className?: string }) {
  const { t } = useTranslation(['training', 'common']);
  const state = useRestTimerState();
  const remaining = useRestRemaining();
  if (!state) return null;
  const pct = state.duration > 0 ? Math.min(100, Math.max(0, (remaining / state.duration) * 100)) : 0;
  const btn =
    'flex min-h-[72px] flex-1 items-center justify-center rounded-2xl border-2 border-border bg-surface2 px-3 text-2xl font-bold tabular-nums active:bg-border';
  return (
    <div role="timer" aria-live="off" aria-label={t('rest.timer')} data-testid="rest-timer" className={cn('flex flex-col gap-3 rounded-3xl bg-surface p-4', className)}>
      <p className="text-center text-lg font-semibold uppercase tracking-wide text-muted">{t('rest.label')}</p>
      <p className="text-center text-7xl font-bold leading-none tabular-nums text-accent sm:text-8xl" data-testid="rest-timer-remaining">
        {formatDuration(remaining)}
      </p>
      <div className="h-2 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        <div className="h-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex gap-3">
        <button type="button" onClick={() => restTimer.adjust(-15)} aria-label={t('rest.minus15Aria')} className={btn}>
          {t('rest.minus15')}
        </button>
        <button type="button" onClick={() => restTimer.adjust(15)} aria-label={t('rest.plus15Aria')} className={btn}>
          {t('rest.plus15')}
        </button>
        <button
          type="button"
          onClick={() => restTimer.skip()}
          data-testid="rest-timer-skip"
          className="flex min-h-[72px] flex-1 items-center justify-center rounded-2xl bg-accent-fill px-3 text-2xl font-bold text-on-accent active:bg-accent-fill/80"
        >
          {t('rest.skip')}
        </button>
      </div>
    </div>
  );
}
