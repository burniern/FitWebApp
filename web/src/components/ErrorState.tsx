import { errorMessage } from '../api/client';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { useTranslation } from 'react-i18next';

interface ErrorStateProps {
  error: unknown;
  onRetry?: () => void;
  title?: string;
}

/** Affichage d'une erreur de chargement avec bouton « Réessayer ». */
export function ErrorState({ error, onRetry, title }: ErrorStateProps) {
  const { t } = useTranslation();
  return (
    <EmptyState
      title={title ?? t('errorState.title')}
      description={errorMessage(error)}
      action={
        onRetry && (
          <Button variant="secondary" block onClick={onRetry}>
            {t('actions.retry')}
          </Button>
        )
      }
    />
  );
}
