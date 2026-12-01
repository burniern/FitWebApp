import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../lib/cn';
import { IconClose } from './icons';

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  children: ReactNode;
  /** Pied fixe (actions principales, à portée du pouce). */
  footer?: ReactNode;
  className?: string;
}

const CLOSE_THRESHOLD_PX = 90;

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

/** Feuille modale depuis le bas : poignée (glisser vers le bas pour fermer), fond cliquable, Échap. */
export function BottomSheet({ open, onClose, title, children, footer, className }: BottomSheetProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const dragStart = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);
  const visible = useVisibleViewport(open);

  // Rappel courant sans relancer l'effet : un `onClose` recréé à chaque rendu ne doit pas redonner le focus au
  // panneau (sinon la saisie dans un champ de la feuille est interrompue à chaque frappe).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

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
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={visible ? { top: visible.top, height: visible.height, bottom: 'auto' } : undefined}
    >
      <div className="absolute inset-0 animate-fade-in bg-black/60" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        tabIndex={-1}
        style={{ transform: dragY ? `translateY(${dragY}px)` : undefined }}
        className={cn(
          'relative flex max-h-[90%] animate-sheet-up flex-col rounded-t-2xl border-t border-border bg-surface focus:outline-none',
          dragStart.current === null && 'transition-transform',
          className,
        )}
      >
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
        <div className="flex shrink-0 items-center justify-between gap-2 pl-4 pr-1">
          <h2 id={titleId} className="text-lg font-semibold">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-12 w-12 items-center justify-center rounded-full text-muted active:bg-surface2"
          >
            <IconClose />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
        {footer && <div className="shrink-0 border-t border-border/60 px-4 pt-3">{footer}</div>}
        {/* Clavier ouvert : la zone sûre du bas est déjà sous le clavier. */}
        {!visible && <div className="pb-safe shrink-0" />}
      </div>
    </div>,
    document.body,
  );
}
