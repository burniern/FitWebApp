/**
 * Web Push côté client : détection des capacités (iOS installé ou non), abonnement / désabonnement,
 * état courant et réenregistrement silencieux de l'abonnement au démarrage.
 *
 * Exigence iOS : `Notification.requestPermission()` doit être appelé directement dans le gestionnaire
 * du clic, avant tout `await` → `subscribe()` l'appelle en toute première instruction.
 */
import type { PushSubscriptionInput } from '@shared/types';
import { api, ApiErrorClass } from '../api/client';
import i18n, { lazyTexts } from '../i18n';

export type PushStatus = 'unsupported' | 'ios-not-installed' | 'denied' | 'default' | 'subscribed' | 'not-subscribed';

export interface PushCapabilities {
  serviceWorker: boolean;
  pushManager: boolean;
  notification: boolean;
  ios: boolean;
  standalone: boolean;
}

/** Délai maximal d'attente du service worker (absent en développement). */
const SW_READY_TIMEOUT_MS = 10_000;

// ───────────── Fonctions pures (testées) ─────────────

/** Décode une chaîne base64url (clé VAPID publique) en octets. */
export function base64UrlToUint8Array(value: string): Uint8Array<ArrayBuffer> {
  const trimmed = value.trim();
  const padding = '='.repeat((4 - (trimmed.length % 4)) % 4);
  const base64 = (trimmed + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** iPhone / iPod / iPad (iPadOS se présente comme « MacIntel » avec écran tactile). */
export function isIosDevice(userAgent: string, platform = '', maxTouchPoints = 0): boolean {
  if (/iPad|iPhone|iPod/.test(userAgent)) return true;
  return platform === 'MacIntel' && maxTouchPoints > 1;
}

/** État affiché à partir des capacités, de la permission et de la présence d'un abonnement. */
export function computeStatus(
  caps: PushCapabilities,
  permission: NotificationPermission | null,
  hasSubscription: boolean,
): PushStatus {
  // Sur iOS, Safari (non installé) n'expose pas PushManager : on explique comment installer l'app.
  if (caps.ios && !caps.standalone) return 'ios-not-installed';
  if (!caps.serviceWorker || !caps.pushManager || !caps.notification || permission === null) return 'unsupported';
  if (permission === 'denied') return 'denied';
  if (permission === 'default') return 'default';
  return hasSubscription ? 'subscribed' : 'not-subscribed';
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  if (x.length !== b.length) return false;
  for (let i = 0; i < x.length; i++) if (x[i] !== b[i]) return false;
  return true;
}

/** Corps de `POST /api/push/subscribe` à partir de `subscription.toJSON()`. */
export function toSubscriptionInput(sub: PushSubscription): PushSubscriptionInput {
  const json = sub.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    throw new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.incomplete'));
  }
  return { endpoint: json.endpoint, keys: { p256dh, auth } };
}

// ───────────── Accès au navigateur ─────────────

function isStandalone(): boolean {
  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  } catch {
    return false;
  }
}

export function detectCapabilities(): PushCapabilities {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { serviceWorker: false, pushManager: false, notification: false, ios: false, standalone: false };
  }
  return {
    serviceWorker: 'serviceWorker' in navigator,
    pushManager: 'PushManager' in window,
    notification: typeof window.Notification !== 'undefined',
    ios: isIosDevice(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
    standalone: isStandalone(),
  };
}

const isSupported = (c: PushCapabilities) => c.serviceWorker && c.pushManager && c.notification;

function currentPermission(): NotificationPermission | null {
  return typeof window.Notification !== 'undefined' ? window.Notification.permission : null;
}

/** Enregistrement déjà actif (sans attendre) — undefined en développement ou avant installation. */
async function existingRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  try {
    return await navigator.serviceWorker.getRegistration();
  } catch {
    return undefined;
  }
}

/** Attend le service worker actif (avec délai maximal). */
async function readyRegistration(): Promise<ServiceWorkerRegistration> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.noServiceWorker'))),
      SW_READY_TIMEOUT_MS,
    ),
  );
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await existingRegistration();
  if (!reg) return null;
  try {
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

/** État courant des notifications sur cet appareil. */
export async function getStatus(): Promise<PushStatus> {
  const caps = detectCapabilities();
  const permission = isSupported(caps) ? currentPermission() : null;
  const sub = permission === 'granted' ? await currentSubscription() : null;
  return computeStatus(caps, permission, sub !== null);
}

/**
 * Active les notifications. À appeler DIRECTEMENT depuis le gestionnaire du clic.
 * Lève une `ApiErrorClass` avec un message français en cas d'échec ou de refus.
 */
export async function subscribe(): Promise<PushStatus> {
  const caps = detectCapabilities();
  if (!isSupported(caps)) {
    throw new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.unsupported'));
  }
  // Première instruction asynchrone : la demande de permission reste liée au geste utilisateur (iOS).
  const permission = await window.Notification.requestPermission();
  if (permission === 'denied') {
    throw new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.denied'));
  }
  if (permission !== 'granted') {
    throw new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.notGranted'));
  }

  const { publicKey } = await api<{ publicKey: string }>('GET', '/api/push/vapid-key');
  const applicationServerKey = base64UrlToUint8Array(publicKey);
  const reg = await readyRegistration();

  let sub = await reg.pushManager.getSubscription();
  // Clé VAPID changée côté serveur : l'ancien abonnement est inutilisable.
  if (sub && !sameKey(sub.options.applicationServerKey, applicationServerKey)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  if (!sub) {
    try {
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
    } catch {
      throw new ApiErrorClass('HTTP', i18n.t('profile:notifications.errors.subscribeFailed'));
    }
  }
  await api<unknown>('POST', '/api/push/subscribe', toSubscriptionInput(sub));
  return 'subscribed';
}

/** Désactive les notifications sur cet appareil (serveur puis navigateur). */
export async function unsubscribe(): Promise<PushStatus> {
  const sub = await currentSubscription();
  if (sub) {
    await api<unknown>('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => false);
  }
  return getStatus();
}

let resynced = false;

/**
 * Au démarrage : si un abonnement existe localement, le renvoie au serveur (POST idempotent),
 * pour couvrir une base réinitialisée ou un changement de serveur. Silencieux en cas d'échec.
 */
export async function resyncSubscription(): Promise<boolean> {
  if (resynced) return false;
  resynced = true;
  try {
    const caps = detectCapabilities();
    if (!isSupported(caps) || currentPermission() !== 'granted') return false;
    const sub = await currentSubscription();
    if (!sub) return false;
    await api<unknown>('POST', '/api/push/subscribe', toSubscriptionInput(sub));
    return true;
  } catch {
    return false;
  }
}

/** Réservé aux tests. */
export function __resetResyncForTests(): void {
  resynced = false;
}

/** Libellé court de l'état (lien depuis la page Profil). */
export const PUSH_STATUS_LABELS: Record<PushStatus, string> = lazyTexts(() => ({
  unsupported: i18n.t('profile:notifications.status.unsupported'),
  'ios-not-installed': i18n.t('profile:notifications.status.iosNotInstalled'),
  denied: i18n.t('profile:notifications.status.denied'),
  default: i18n.t('profile:notifications.status.off'),
  'not-subscribed': i18n.t('profile:notifications.status.off'),
  subscribed: i18n.t('profile:notifications.status.on'),
}));
