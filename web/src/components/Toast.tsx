import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { getPreferences } from '../lib/preferences';
import { IconClose } from './icons';

export type ToastVariant = 'info' | 'success' | 'error';

export interface ToastOptions {
  variant?: ToastVariant;
  /** Durée d'affichage en ms (défaut 3500 ; au moins 6 s en mode « grand confort »). */
  duration?: number;
  action?: { label: string; onClick: () => void };
}

interface ToastItem extends Required<Pick<ToastOptions, 'variant' | 'duration'>> {
  id: number;
  message: string;
  action?: ToastOptions['action'];
}

interface ToastContextValue {
  show: (message: string, options?: ToastOptions) => number;
  dismiss: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const VARIANT_CLASSES: Record<ToastVariant, string> = {
  info: 'border-border bg-surface2 text-text',
  success: 'border-accent/50 bg-surface2 text-text',
  error: 'border-danger/60 bg-surface2 text-text',
};

const DOT: Record<ToastVariant, string> = { info: 'bg-muted', success: 'bg-accent', error: 'bg-danger' };

/** Toasts visibles en même temps (les plus anciens disparaissent). */
export const MAX_TOASTS = 2;
const COMFORT_MIN_DURATION = 6000;

/** Durée effective : en mode « grand confort », jamais moins de 6 s. */
export function toastDuration(requested: number | undefined, comfort: boolean): number {
  const d = requested ?? 3500;
  return comfort ? Math.max(COMFORT_MIN_DURATION, d) : d;
}

/** Minuterie d'un toast : suspendue au survol et au focus (WCAG 2.2.1), reprise ensuite pour le temps restant. */
interface ToastTimer {
  handle: ReturnType<typeof setTimeout> | null;
  remaining: number;
  startedAt: number;
}

/**
 * Notifications éphémères. Accessibilité :
 * - erreurs annoncées immédiatement (`role="alert"`), autres messages poliment (`role="status"`) ;
 * - bouton « Fermer » sur chaque toast ;
 * - la disparition automatique est suspendue tant que le pointeur survole le toast ou que le focus y est.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t: translate } = useTranslation();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ToastTimer>());

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
    const timer = timers.current.get(id);
    if (timer?.handle) clearTimeout(timer.handle);
    timers.current.delete(id);
  }, []);

  const start = useCallback(
    (id: number) => {
      const timer = timers.current.get(id);
      if (!timer || timer.handle) return;
      timer.startedAt = Date.now();
      timer.handle = setTimeout(() => dismiss(id), timer.remaining);
    },
    [dismiss],
  );

  const pause = useCallback((id: number) => {
    const timer = timers.current.get(id);
    if (!timer?.handle) return;
    clearTimeout(timer.handle);
    timer.handle = null;
    timer.remaining = Math.max(1000, timer.remaining - (Date.now() - timer.startedAt));
  }, []);

  const show = useCallback(
    (message: string, options: ToastOptions = {}) => {
      const id = nextId.current++;
      const item: ToastItem = {
        id,
        message,
        variant: options.variant ?? 'info',
        duration: toastDuration(options.duration, getPreferences().comfort),
        action: options.action,
      };
      setToasts((list) => {
        const kept = list.slice(-(MAX_TOASTS - 1));
        for (const old of list) {
          if (!kept.includes(old)) {
            const timer = timers.current.get(old.id);
            if (timer?.handle) clearTimeout(timer.handle);
            timers.current.delete(old.id);
          }
        }
        return [...kept, item];
      });
      timers.current.set(id, { handle: null, remaining: item.duration, startedAt: Date.now() });
      start(id);
      return id;
    },
    [start],
  );

  useEffect(() => {
    const map = timers.current;
    return () =>
      map.forEach((t) => {
        if (t.handle) clearTimeout(t.handle);
      });
  }, []);

  const value = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Mobile : au-dessus de la barre d'onglets ; tablette/PC : coin inférieur (fin de ligne). */}
      <div
        className="pointer-events-none fixed inset-x-0 z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:end-6 sm:w-[24rem] sm:items-stretch sm:px-0"
        style={{ bottom: 'var(--toast-offset)' }}
        aria-label={translate('toast.region')}
        role="region"
        data-testid="toast-region"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.variant === 'error' ? 'alert' : 'status'}
            aria-live={t.variant === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
            data-testid={`toast-${t.variant}`}
            onMouseEnter={() => pause(t.id)}
            onMouseLeave={() => start(t.id)}
            onFocus={() => pause(t.id)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) start(t.id);
            }}
            className={cn(
              'pointer-events-auto flex w-full max-w-md animate-toast-in items-center gap-2 rounded-xl border py-1 pe-1 ps-4 shadow-lg shadow-black/40',
              VARIANT_CLASSES[t.variant],
            )}
          >
            <span className={cn('h-2 w-2 shrink-0 rounded-full', DOT[t.variant])} aria-hidden="true" />
            <p className="flex-1 py-2 text-sm">{t.message}</p>
            {t.action && (
              <button
                type="button"
                className="min-h-touch min-w-touch shrink-0 px-2 text-sm font-semibold text-accent"
                onClick={() => {
                  t.action?.onClick();
                  dismiss(t.id);
                }}
              >
                {t.action.label}
              </button>
            )}
            <button
              type="button"
              aria-label={translate('toast.dismiss')}
              data-testid="toast-dismiss"
              className="flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full text-muted hover:bg-border/40 active:bg-border/40"
              onClick={() => dismiss(t.id)}
            >
              <IconClose size={18} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast doit être utilisé dans <ToastProvider>.');
  return ctx;
}
