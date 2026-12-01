import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ErrorBoundary } from './ErrorBoundary';

function Boom({ message }: { message: string }): JSX.Element {
  throw new Error(message);
}

describe('ErrorBoundary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('remplace une page en erreur par un message français et un bouton « Recharger »', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Boom message="Cannot read properties of undefined" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Oups, un problème est survenu');
    expect(screen.getByRole('button', { name: 'Recharger' })).toBeInTheDocument();
    // Le message technique anglais n'est pas montré à l'utilisateur.
    expect(screen.queryByText(/Cannot read/)).not.toBeInTheDocument();
  });

  it('module chargé à la demande indisponible → invite à vérifier la connexion', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <ErrorBoundary>
        <Boom message="Failed to fetch dynamically imported module: /assets/ProgressPage.js" />
      </ErrorBoundary>,
    );
    expect(screen.getByText(/Vérifiez votre connexion/)).toBeInTheDocument();
  });

  it('se réinitialise quand la clé (page) change', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { rerender } = render(
      <ErrorBoundary resetKey="/a">
        <Boom message="x" />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    rerender(
      <ErrorBoundary resetKey="/b">
        <p>Page B</p>
      </ErrorBoundary>,
    );
    expect(screen.getByText('Page B')).toBeInTheDocument();
  });
});
