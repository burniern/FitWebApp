import { registerSW } from 'virtual:pwa-register';
import i18n from '../i18n';

const UPDATED_KEY = 'fw-sw-updated';
const UPDATE_CHECK_MS = 60 * 60 * 1000;

/**
 * Enregistre le service worker (mise à jour automatique : `registerType: 'autoUpdate'`).
 * Quand une nouvelle version prend la main, la page est rechargée par vite-plugin-pwa ;
 * on mémorise l'événement pour afficher un toast après le rechargement.
 */
export function setupPwa(notify: (message: string) => void): void {
  if (import.meta.env.DEV || !('serviceWorker' in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) return; // première installation : pas une mise à jour
    try {
      sessionStorage.setItem(UPDATED_KEY, '1');
    } catch {
      /* stockage indisponible */
    }
  });
  registerSW({
    immediate: true,
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      setInterval(() => {
        if (navigator.onLine) void registration.update();
      }, UPDATE_CHECK_MS);
    },
    onOfflineReady() {
      notify(i18n.t('common:pwa.offlineReady'));
    },
  });
}

/** true (une seule fois) si la page vient d'être rechargée suite à une mise à jour. */
export function consumeUpdateFlag(): boolean {
  try {
    if (sessionStorage.getItem(UPDATED_KEY)) {
      sessionStorage.removeItem(UPDATED_KEY);
      return true;
    }
  } catch {
    /* stockage indisponible */
  }
  return false;
}
