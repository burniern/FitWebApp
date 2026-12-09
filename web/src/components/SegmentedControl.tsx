import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import { cn } from '../lib/cn';

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  /** Préfixe des data-testid (`<prefix>-<valeur>`). */
  testIdPrefix?: string;
  size?: 'md' | 'sm';
  className?: string;
  /** 'tabs' (onglets) ou 'radio' (choix exclusif dans un formulaire). */
  kind?: 'tabs' | 'radio';
  /**
   * Une seule ligne qui défile horizontalement (nombreux onglets sur iPhone) au lieu de passer à la ligne : pas de
   * barre de défilement visible, l'option choisie est ramenée dans la vue au chargement et à chaque changement.
   */
  scrollable?: boolean;
}

/** Défilement horizontal qui rend entièrement visible l'enfant [left, right] d'un conteneur [scrollLeft, +width]. */
export function scrollLeftToReveal(scrollLeft: number, width: number, left: number, right: number, margin = 8): number {
  if (left - margin < scrollLeft) return Math.max(0, left - margin);
  if (right + margin > scrollLeft + width) return right + margin - width;
  return scrollLeft;
}

/** Index visé par une touche de navigation (flèches avec bouclage, Début, Fin), sinon null. */
export function segmentKeyTarget(key: string, index: number, count: number, rtl = false): number | null {
  if (count === 0) return null;
  const step =
    key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : key === 'ArrowRight' ? (rtl ? -1 : 1) : key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
  if (step !== 0) return (index + step + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/**
 * Sélecteur segmenté (onglets ou choix exclusif), cibles ≥ 48 px.
 * Clavier (motif WAI-ARIA) : un seul arrêt de tabulation (tabindex itinérant sur l'option choisie) ; les
 * flèches, Début et Fin déplacent le focus et sélectionnent l'option.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  testIdPrefix,
  size = 'md',
  className,
  kind = 'tabs',
  scrollable = false,
}: SegmentedControlProps<T>) {
  const tabs = kind === 'tabs';
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const listRef = useRef<HTMLDivElement | null>(null);
  const activeIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );

  // Option choisie toujours visible dans la ligne défilante (sans scrollIntoView, qui ferait aussi défiler la page).
  useLayoutEffect(() => {
    const list = listRef.current;
    const button = refs.current[activeIndex];
    if (!scrollable || !list || !button) return;
    const next = scrollLeftToReveal(list.scrollLeft, list.clientWidth, button.offsetLeft, button.offsetLeft + button.offsetWidth);
    if (next !== list.scrollLeft) list.scrollLeft = next;
  }, [scrollable, activeIndex, options.length]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    const target = segmentKeyTarget(e.key, index, options.length, rtl);
    if (target === null) return;
    e.preventDefault();
    const option = options[target];
    if (!option) return;
    refs.current[target]?.focus();
    if (option.value !== value) onChange(option.value);
  };

  return (
    <div
      ref={listRef}
      role={tabs ? 'tablist' : 'radiogroup'}
      aria-label={ariaLabel}
      data-segmented=""
      data-scrollable={scrollable ? '' : undefined}
      className={cn(
        'rounded-xl bg-surface2 p-1',
        scrollable ? 'no-scrollbar relative flex max-w-full flex-nowrap overflow-x-auto overscroll-x-contain' : 'flex flex-wrap',
        className,
      )}
    >
      {options.map((o, i) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role={tabs ? 'tab' : 'radio'}
            aria-selected={tabs ? active : undefined}
            aria-checked={tabs ? undefined : active}
            tabIndex={i === activeIndex ? 0 : -1}
            data-testid={testIdPrefix ? `${testIdPrefix}-${o.value}` : undefined}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn(
              'rounded-lg py-1 font-semibold transition-colors',
              scrollable ? 'shrink-0 grow whitespace-nowrap px-4' : 'min-w-min flex-1 basis-0 break-words px-2',
              size === 'md' ? 'min-h-touch text-base' : 'min-h-touch text-sm',
              active ? 'bg-surface text-accent shadow shadow-black/30' : 'text-muted active:text-text',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
