/// <reference lib="webworker" />
/**
 * Service worker FitWebApp (vite-plugin-pwa, stratégie injectManifest).
 * - précache de l'app shell (self.__WB_MANIFEST) + repli de navigation vers index.html ;
 * - network-first avec cache pour le catalogue d'exercices (liste, méta, fiche) et /media/* ; le reste de l'API
 *   (dont les routes personnelles /api/exercises/:id/last et /progress) n'est jamais mis en cache ;
 * - message `CLEAR_USER_CACHES` (déconnexion / changement d'utilisateur) : vide les caches `api-*` ;
 * - notifications Web Push (payload JSON { title, body, tag?, url? }) et clic sur notification.
 */
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { clientsClaim } from 'workbox-core';
import { CATALOG_CACHE, CLEAR_USER_CACHES, isCatalogPath, isUserDataCache, LEGACY_CACHES } from './lib/swRoutes';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
};

// Mise à jour automatique : le nouveau SW prend la main dès son installation.
void self.skipWaiting();
clientsClaim();

precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();

// Navigation SPA → index.html, sauf pour l'API et les médias.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), {
    denylist: [/^\/api(\/|$)/, /^\/media(\/|$)/],
  }),
);

// Ancien cache qui pouvait contenir des routes personnelles (dernière séance, progression).
self.addEventListener('activate', (event) => {
  event.waitUntil(Promise.all(LEGACY_CACHES.map((name) => caches.delete(name))));
});

async function clearUserCaches(): Promise<void> {
  const names = await caches.keys();
  await Promise.all(names.filter(isUserDataCache).map((n) => caches.delete(n)));
}

self.addEventListener('message', (event) => {
  const data = event.data as { type?: unknown } | null;
  if (data && data.type === CLEAR_USER_CACHES) event.waitUntil(clearUserCaches());
});

// Catalogue d'exercices (liste, méta, fiche) : réseau d'abord, cache si hors ligne.
registerRoute(
  ({ url, request }) => request.method === 'GET' && url.origin === self.location.origin && isCatalogPath(url.pathname),
  new NetworkFirst({
    cacheName: CATALOG_CACHE,
    networkTimeoutSeconds: 4,
    plugins: [new ExpirationPlugin({ maxEntries: 300, maxAgeSeconds: 30 * 24 * 3600 })],
  }),
);

// Images d'exercices.
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' && url.origin === self.location.origin && url.pathname.startsWith('/media/'),
  new NetworkFirst({
    cacheName: 'media',
    networkTimeoutSeconds: 4,
    plugins: [new ExpirationPlugin({ maxEntries: 2000, maxAgeSeconds: 90 * 24 * 3600 })],
  }),
);

// ───────────── Web Push ─────────────

interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
}

function parsePayload(data: PushMessageData | null): PushPayload {
  const fallback: PushPayload = { title: 'FitWebApp', body: '' };
  if (!data) return fallback;
  try {
    const json: unknown = data.json();
    if (typeof json === 'object' && json !== null) {
      const o = json as Record<string, unknown>;
      return {
        title: typeof o.title === 'string' && o.title ? o.title : fallback.title,
        body: typeof o.body === 'string' ? o.body : '',
        tag: typeof o.tag === 'string' ? o.tag : undefined,
        url: typeof o.url === 'string' ? o.url : undefined,
      };
    }
  } catch {
    // Payload texte brut.
    return { ...fallback, body: data.text() };
  }
  return fallback;
}

self.addEventListener('push', (event) => {
  const p = parsePayload(event.data);
  const options: NotificationOptions & { renotify?: boolean } = {
    body: p.body,
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    lang: 'fr',
    data: { url: p.url ?? '/' },
  };
  if (p.tag) {
    options.tag = p.tag;
    options.renotify = true; // ex. minuteur de repos : remplace et re-signale
  }
  event.waitUntil(self.registration.showNotification(p.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const raw = (event.notification.data as { url?: unknown } | null)?.url;
  const target = new URL(typeof raw === 'string' ? raw : '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const exact = windows.find((c) => c.url === target);
      if (exact) {
        await exact.focus();
        return;
      }
      const sameOrigin = windows.find((c) => new URL(c.url).origin === self.location.origin);
      if (sameOrigin) {
        await sameOrigin.focus();
        await sameOrigin.navigate(target).catch(() => undefined);
        return;
      }
      await self.clients.openWindow(target);
    })(),
  );
});
