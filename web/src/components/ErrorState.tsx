import { errorMessage } from '../api/client';
import { Button } from './Button';
import { EmptyState } from './EmptyState';

interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  title?: string;
}

/** Affichage d'une erreur de chargement avec bouton « Réessayer ». */
export function ErrorState({ error, onRetry, title = 'Impossible de charger les données' }: ErrorStateProps) {
  return (
    <EmptyState
      title={title}
      description={errorMessage(error)}
      action={
        onRetry && (
          <Button variant="secondary" block onClick={onRetry}>
            Réessayer
          </Button>
        )
      }
    />
  );
}
