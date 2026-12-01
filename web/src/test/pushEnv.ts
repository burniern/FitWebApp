import { vi } from 'vitest';

/** Simule les API navigateur du Web Push (jsdom n'en fournit aucune). */
export interface FakePushOptions {
  ios?: boolean;
  standalone?: boolean;
  /** false : pas de service worker / PushManager / Notification. */
  supported?: boolean;
  permission?: NotificationPermission;
  /** Permission renvoyée par requestPermission(). */
  grant?: NotificationPermission;
  subscribed?: boolean;
  /** Clé applicationServerKey de l'abonnement existant. */
  subscriptionKey?: Uint8Array;
}

export const FAKE_ENDPOINT = 'https://web.push.apple.com/abc123';
export const FAKE_KEYS = { p256dh: 'BPk3cbBvDbN0R6k1x8Yw', auth: 'c2VjcmV0LWF1dGg' };

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const defined: Array<[object, string]> = [];

function define(target: object, key: string, value: unknown) {
  Object.defineProperty(target, key, { value, configurable: true, writable: true });
  defined.push([target, key]);
}

export function installFakePush(opts: FakePushOptions = {}) {
  const { ios = false, standalone = false, supported = true, permission = 'default', grant = 'granted' } = opts;
  const state = {
    permission,
    subscription: null as PushSubscription | null,
  };

  const makeSub = (key: Uint8Array | null): PushSubscription => {
    const sub = {
      endpoint: FAKE_ENDPOINT,
      options: { applicationServerKey: key ? key.slice().buffer : null, userVisibleOnly: true },
      toJSON: () => ({ endpoint: FAKE_ENDPOINT, expirationTime: null, keys: { ...FAKE_KEYS } }),
      unsubscribe: vi.fn(async () => {
        state.subscription = null;
        return true;
      }),
    };
    return sub as unknown as PushSubscription;
  };
  if (opts.subscribed) state.subscription = makeSub(opts.subscriptionKey ?? null);

  const pushManager = {
    getSubscription: vi.fn(async () => state.subscription),
    subscribe: vi.fn(async (o: PushSubscriptionOptionsInit) => {
      state.subscription = makeSub(o.applicationServerKey as Uint8Array);
      return state.subscription;
    }),
  };
  const registration = { pushManager } as unknown as ServiceWorkerRegistration;
  const requestPermission = vi.fn(async () => {
    state.permission = grant;
    return grant;
  });

  define(navigator, 'userAgent', ios ? IPHONE_UA : DESKTOP_UA);
  define(navigator, 'standalone', ios ? standalone : undefined);
  define(window, 'matchMedia', (q: string) => ({ matches: q.includes('standalone') && standalone, media: q }));
  if (supported && (!ios || standalone)) {
    define(navigator, 'serviceWorker', {
      ready: Promise.resolve(registration),
      getRegistration: vi.fn(async () => registration),
    });
    define(window, 'PushManager', function PushManager() {});
    define(window, 'Notification', {
      get permission() {
        return state.permission;
      },
      requestPermission,
    });
  }
  return { state, pushManager, requestPermission };
}

export function uninstallFakePush() {
  while (defined.length) {
    const [target, key] = defined.pop()!;
    delete (target as Record<string, unknown>)[key];
  }
}
