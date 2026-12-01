import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Button } from './Button';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Change de valeur (ex. chemin de la page) → l'erreur affichée est effacée. */
  resetKey?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
  resetKey: string | undefined;
}

/** Module chargé à la demande introuvable (hors ligne, ou nouvelle version déployée). */
function isChunkError(error: Error): boolean {
  return /dynamically imported module|Importing a module script failed|Failed to fetch|error loading dynamically/i.test(
    error.message,
  );
}

/**
 * Filet de sécurité global : une erreur de rendu affiche un message en français et un bouton
 * « Recharger » au lieu d'une page blanche.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, resetKey: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error };
  }

  static getDerivedStateFromProps(props: ErrorBoundaryProps, state: ErrorBoundaryState): Partial<ErrorBoundaryState> | null {
    if (props.resetKey !== state.resetKey) return { error: null, resetKey: props.resetKey };
    return null;
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Erreur d’affichage', error, info.componentStack);
  }

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const description =
      isChunkError(error) || offline
        ? 'Cette page n’a pas pu être chargée. Vérifiez votre connexion puis rechargez l’application.'
        : 'Une erreur inattendue est survenue. Rechargez l’application ; vos données enregistrées ne sont pas perdues.';
    return (
      <div
        role="alert"
        className="flex min-h-[60dvh] flex-col items-center justify-center gap-3 px-6 py-12 text-center"
        data-testid="error-boundary"
      >
        <h1 className="text-xl font-bold">Oups, un problème est survenu</h1>
        <p className="max-w-xs text-sm text-muted">{description}</p>
        <div className="mt-2 w-full max-w-xs">
          <Button block onClick={() => window.location.reload()}>
            Recharger
          </Button>
        </div>
      </div>
    );
  }
}
