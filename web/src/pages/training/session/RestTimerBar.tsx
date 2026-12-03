import { formatDuration } from '../../../lib/format';
import { restTimer, useRestRemaining, useRestTimerState } from '../../../lib/restTimer';

/** Barre flottante du minuteur de repos (bas d'écran, à portée du pouce). */
export function RestTimerBar() {
  const state = useRestTimerState();
  const remaining = useRestRemaining();
  if (!state) return null;
  const pct = state.duration > 0 ? Math.min(100, Math.max(0, (remaining / state.duration) * 100)) : 0;
  return (
    <div
      role="timer"
      aria-live="off"
      aria-label="Minuteur de repos"
      data-testid="rest-timer"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface/95 px-3 pt-2 backdrop-blur pb-safe"
    >
      <div className="mx-auto max-w-lg">
        <div className="h-1 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
          <div className="h-full bg-accent-fill transition-[width] duration-200" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center gap-2 py-2">
          <button
            type="button"
            onClick={() => restTimer.adjust(-15)}
            aria-label="Retirer 15 secondes"
            className="flex h-12 min-w-[56px] items-center justify-center rounded-xl bg-surface2 px-2 font-semibold tabular-nums active:bg-border"
          >
            −15 s
          </button>
          <div className="min-w-0 flex-1 text-center">
            <span className="block truncate text-xs uppercase tracking-wide text-muted">
              Repos{state.exerciseName ? ` · ${state.exerciseName}` : ''}
            </span>
            <span className="block text-4xl font-bold leading-none tabular-nums text-accent" data-testid="rest-timer-remaining">
              {formatDuration(remaining)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => restTimer.adjust(15)}
            aria-label="Ajouter 15 secondes"
            className="flex h-12 min-w-[56px] items-center justify-center rounded-xl bg-surface2 px-2 font-semibold tabular-nums active:bg-border"
          >
            +15 s
          </button>
          <button
            type="button"
            onClick={() => restTimer.skip()}
            data-testid="rest-timer-skip"
            className="flex h-12 items-center justify-center rounded-xl bg-accent-fill px-4 font-semibold text-on-accent active:bg-accent-fill/80"
          >
            Passer
          </button>
        </div>
      </div>
    </div>
  );
}
