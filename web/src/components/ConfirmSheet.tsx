import type { ReactNode } from 'react';
import { BottomSheet } from './BottomSheet';
import { Button } from './Button';

interface ConfirmSheetProps {
  open: boolean;
  title: string;
  message?: ReactNode;
  confirmLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
  loading?: boolean;
}

/** Confirmation d'une action destructive (feuille basse, bouton danger à portée du pouce). */
export function ConfirmSheet({
  open,
  title,
  message,
  confirmLabel = 'Supprimer',
  onConfirm,
  onClose,
  loading,
}: ConfirmSheetProps) {
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex gap-3 pb-3">
          <Button variant="secondary" block onClick={onClose}>
            Annuler
          </Button>
          <Button variant="danger" block loading={loading} onClick={onConfirm} data-testid="confirm-delete">
            {confirmLabel}
          </Button>
        </div>
      }
    >
      {message && <p className="text-muted">{message}</p>}
    </BottomSheet>
  );
}
