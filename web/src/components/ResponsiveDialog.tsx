import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cn } from '../lib/cn';
import { useBreakpoint } from '../lib/useBreakpoint';
import { IconClose } from './icons';

export interface ResponsiveDialogProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  /** Pied fixe (actions principales, à portée du pouce sur mobile). */
  footer?: ReactNode;
  className?: string;
  /** Force une présentation (par défaut : feuille < 640 px, dialogue centré au-delà). */
  variant?: 'auto' | 'sheet' | 'dialog';
}

const CLOSE_THRESHOLD_PX = 90;

/**
 * Pile des fenêtres ouvertes (dialogues imbriqués : confirmation au-dessus d'une feuille…). Seule celle du dessus
 * réagit à Échap et piège le focus ; à sa fermeture, la précédente reprend la main.
 */
interface StackEntry {
  id: symbol;
  /** Profondeur d'imbrication React (une fenêtre ouverte depuis une autre est au-dessus, même montée en même temps). */
  depth: number;
}
const dialogStack: StackEntry[] = [];
/** Fenêtre du dessus : la plus profonde ; à profondeur égale, la dernière ouverte. */
function topDialog(): symbol | undefined {
  let top: StackEntry | undefined;
  for (const e of dialogStack) if (!top || e.depth >= top.depth) top = e;
  return top?.id;
}
const isTopDialog = (id: symbol) => topDialog() === id;
/**
 * Verrou de défilement de la page, tenu tant qu'au moins une fenêtre est ouverte (et non par fenêtre : des
 * fenêtres fermées dans le désordre ne doivent pas laisser la page bloquée).
 */
let savedOverflow: string | null = null;
function lockScroll(): void {
  if (savedOverflow === null) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}
function unlockScrollIfIdle(): void {
  if (dialogStack.length === 0 && savedOverflow !== null) {
    document.body.style.overflow = savedOverflow;
    savedOverflow = null;
  }
}
const DialogDepth = createContext(0);
/** Tests : nombre de fenêtres ouvertes. */
export const openDialogCount = (): number => dialogStack.length;
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Zone réellement visible (visualViewport). Sur Safari iOS, le clavier ne réduit pas le « layout viewport » :
 * un élément `fixed; bottom: 0` passe sous le clavier. On cale donc la feuille sur la partie visible.
 */
function useVisibleViewport(active: boolean): { top: number; height: number } | null {
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) return;
    const update = () => {
      // Pas de clavier (ou écart négligeable) : comportement normal en plein écran.
      const covered = window.innerHeight - vv.height;
      setBox(covered > 80 ? { top: vv.offsetTop, height: vv.height } : null);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setBox(null);
    };
  }, [active]);
  return box;
}

/**
 * Fenêtre modale adaptative : feuille depuis le bas sur mobile (poignée : glisser vers le bas pour fermer),
 * dialogue centré (≤ 560 px) sur tablette et PC. Fond cliquable, Échap, focus piégé puis restitué.
 * Remplace `BottomSheet` (même API, réexportée sous ce nom).
 */
export function ResponsiveDialog({ open, onClose, title, children, footer, className, variant = 'auto' }: ResponsiveDialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const bp = useBreakpoint();
  const sheet = variant === 'sheet' || (variant === 'auto' && bp === 'mobile');
  const visible = useVisibleViewport(open && sheet);

  // Rappel courant sans relancer l'effet : un `onClose` recréé à chaque rendu ne doit pas redonner le focus au
  // panneau (sinon la saisie dans un champ de la feuille est interrompue à chaque frappe).
  const depth = useContext(DialogDepth) + 1;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const id = Symbol('dialog');
    dialogStack.push({ id, depth });
    const onKey = (e: KeyboardEvent) => {
      if (!isTopDialog(id)) return;
      if (e.key === 'Escape') {
        // Une seule fenêtre fermée par appui (celle du dessus), même si plusieurs écoutent le document.
        e.stopImmediatePropagation();
        onCloseRef.current();
        return;
      }
      // Piège à focus : Tab / Maj+Tab restent dans la fenêtre.
      if (e.key === 'Tab' && panelRef.current) {
        const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
        if (items.length === 0) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    lockScroll();
    // Fenêtre imbriquée montée en même temps que sa parente : le focus reste à celle du dessus.
    if (isTopDialog(id)) panelRef.current?.focus();
    return () => {
      const at = dialogStack.findIndex((e) => e.id === id);
      if (at >= 0) dialogStack.splice(at, 1);
      document.removeEventListener('keydown', onKey);
      unlockScrollIfIdle();
      if (previouslyFocused?.isConnected) previouslyFocused.focus({ preventScroll: true });
    };
  }, [open, depth]);

  useEffect(() => {
    if (!open) setDragY(0);
  }, [open]);

  if (!open) return null;

  const onPointerDown = (e: React.PointerEvent) => {
    dragStart.current = e.clientY;
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (dragStart.current === null) return;
    setDragY(Math.max(0, e.clientY - dragStart.current));
  };
  const onPointerUp = () => {
    if (dragStart.current === null) return;
    dragStart.current = null;
    if (dragY > CLOSE_THRESHOLD_PX) onClose();
    else setDragY(0);
  };

  return createPortal(
    <div
      className={cn('fixed inset-0 z-50 flex flex-col', sheet ? 'justify-end' : 'items-center justify-center p-6')}
      style={sheet && visible ? { top: visible.top, height: visible.height, bottom: 'auto' } : undefined}
      data-variant={sheet ? 'sheet' : 'dialog'}
    >
      <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        style={{ transform: sheet && dragY ? `translateY(${dragY}px)` : undefined }}
        className={cn(
          'relative flex flex-col bg-surface focus:outline-none',
          sheet
            ? 'max-h-[90%] animate-sheet-up rounded-t-2xl border-t border-divider'
            : 'max-h-[85dvh] w-full max-w-dialog animate-dialog-in rounded-2xl border border-divider shadow-2xl shadow-black/40',
          sheet && dragStart.current === null && 'transition-transform',
          className,
        )}
      >
        {sheet ? (
          <div
            className="flex h-6 shrink-0 cursor-grab touch-none items-center justify-center"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            aria-hidden="true"
          >
            <span className="h-1.5 w-10 rounded-full bg-border" />
          </div>
        ) : (
          <div className="h-3 shrink-0" aria-hidden="true" />
        )}
        <div className="flex shrink-0 items-center justify-between gap-2 pe-1 ps-4">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('dialog.close')}
            className="flex min-h-touch min-w-touch items-center justify-center rounded-full text-muted hover:bg-surface2 active:bg-surface2"
          >
            <IconClose />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          <DialogDepth.Provider value={depth}>{children}</DialogDepth.Provider>
        </div>
        {footer && <div className={cn('shrink-0 border-t border-divider px-4 pt-3', !sheet && 'pb-1')}>{footer}</div>}
        {/* Clavier ouvert : la zone sûre du bas est déjà sous le clavier. */}
        {sheet && !visible && <div className="pb-safe shrink-0" />}
      </div>
    </div>,
    document.body,
  );
}
