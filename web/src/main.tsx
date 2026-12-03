import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './i18n';
import { installAppearance } from './app/appearance';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles.css';

// Thème, langue, confort et unités appliqués AVANT le premier rendu (pas de flash de thème).
installAppearance();

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable');

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
