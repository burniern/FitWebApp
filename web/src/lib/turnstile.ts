/**
 * Cloudflare Turnstile (anti-robots) chargé à la demande, uniquement sur les écrans qui en ont besoin
 * (inscription, mot de passe oublié) et seulement si le serveur fournit une clé de site.
 * La CSP serveur doit autoriser `https://challenges.cloudflare.com` en `script-src` et `frame-src`.
 */

export const TURNSTILE_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=fwTurnstileReady';

export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  language?: string;
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: () => void;
}

export interface TurnstileApi {
  render: (el: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
    fwTurnstileReady?: () => void;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Insère le script une seule fois ; résout avec l'API Turnstile. */
export function loadTurnstile(doc: Document = document): Promise<TurnstileApi> {
  if (typeof window !== 'undefined' && window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    window.fwTurnstileReady = () => {
      if (window.turnstile) resolve(window.turnstile);
      else reject(new Error('turnstile'));
    };
    const script = doc.createElement('script');
    script.src = TURNSTILE_SRC;
    script.async = true;
    script.defer = true;
    script.onerror = () => {
      loading = null;
      script.remove();
      reject(new Error('turnstile'));
    };
    doc.head.appendChild(script);
  });
  return loading;
}

/** Réservé aux tests. */
export function resetTurnstileLoader(): void {
  loading = null;
}

export const TURNSTILE_TEXTS = {
  waiting: 'Vérification anti-robots en cours… Réessayez dans un instant.',
  failed: 'La vérification anti-robots n’a pas pu se charger. Vérifiez votre connexion puis rechargez la page.',
  label: 'Vérification anti-robots',
} as const;
