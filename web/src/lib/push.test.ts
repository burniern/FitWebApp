import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bodyOf, mockApi } from '../test/mockApi';
import { FAKE_ENDPOINT, FAKE_KEYS, installFakePush, uninstallFakePush } from '../test/pushEnv';
import {
  __resetResyncForTests,
  base64UrlToUint8Array,
  computeStatus,
  getStatus,
  isIosDevice,
  resyncSubscription,
  subscribe,
  unsubscribe,
  type PushCapabilities,
} from './push';

// Clé VAPID publique réelle (65 octets, point P-256 non compressé commençant par 0x04).
const VAPID = 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U';

afterEach(() => {
  uninstallFakePush();
  vi.unstubAllGlobals();
});
beforeEach(() => __resetResyncForTests());

describe('base64UrlToUint8Array', () => {
  it('décode une clé VAPID base64url sans remplissage', () => {
    const bytes = base64UrlToUint8Array(VAPID);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(0x04);
  });

  it('gère les caractères - et _ et le remplissage manquant', () => {
    // 0xfb 0xff 0xbf → base64 « +/+/ » → base64url « -_-_ »
    expect(Array.from(base64UrlToUint8Array('-_-_'))).toEqual([0xfb, 0xff, 0xbf]);
    expect(Array.from(base64UrlToUint8Array('AQ'))).toEqual([1]);
    expect(Array.from(base64UrlToUint8Array('AQI'))).toEqual([1, 2]);
    expect(Array.from(base64UrlToUint8Array(' AQID '))).toEqual([1, 2, 3]);
  });
});

describe('isIosDevice', () => {
  it('reconnaît iPhone et iPad (iPadOS = MacIntel tactile)', () => {
    expect(isIosDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)')).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 5)).toBe(true);
    expect(isIosDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 'MacIntel', 0)).toBe(false);
    expect(isIosDevice('Mozilla/5.0 (Linux; Android 14)', 'Linux armv8l', 5)).toBe(false);
  });
});

describe('computeStatus', () => {
  const full: PushCapabilities = { serviceWorker: true, pushManager: true, notification: true, ios: false, standalone: false };
  it('iOS dans Safari (non installé) → ios-not-installed, même sans PushManager', () => {
    expect(computeStatus({ ...full, ios: true, pushManager: false, notification: false }, null, false)).toBe('ios-not-installed');
  });
  it('iOS installé', () => {
    expect(computeStatus({ ...full, ios: true, standalone: true }, 'granted', true)).toBe('subscribed');
    expect(computeStatus({ ...full, ios: true, standalone: true, pushManager: false }, null, false)).toBe('unsupported');
  });
  it('permissions et abonnement', () => {
    expect(computeStatus({ ...full, pushManager: false }, 'default', false)).toBe('unsupported');
    expect(computeStatus(full, 'denied', false)).toBe('denied');
    expect(computeStatus(full, 'default', false)).toBe('default');
    expect(computeStatus(full, 'granted', false)).toBe('not-subscribed');
    expect(computeStatus(full, 'granted', true)).toBe('subscribed');
  });
});

describe('getStatus (API simulées)', () => {
  it('jsdom sans API push → unsupported', async () => {
    expect(await getStatus()).toBe('unsupported');
  });
  it('iPhone dans Safari → ios-not-installed', async () => {
    installFakePush({ ios: true, standalone: false });
    expect(await getStatus()).toBe('ios-not-installed');
  });
  it('iPhone installé, abonné → subscribed', async () => {
    installFakePush({ ios: true, standalone: true, permission: 'granted', subscribed: true });
    expect(await getStatus()).toBe('subscribed');
  });
  it('refusé → denied', async () => {
    installFakePush({ permission: 'denied' });
    expect(await getStatus()).toBe('denied');
  });
  it('autorisé sans abonnement → not-subscribed', async () => {
    installFakePush({ permission: 'granted' });
    expect(await getStatus()).toBe('not-subscribed');
  });
});

describe('subscribe / unsubscribe', () => {
  it('demande la permission avant tout appel réseau, s’abonne avec la clé convertie puis enregistre l’abonnement', async () => {
    const env = installFakePush({ permission: 'default' });
    const order: string[] = [];
    env.requestPermission.mockImplementation(async () => {
      order.push('permission');
      env.state.permission = 'granted';
      return 'granted';
    });
    let posted: unknown = null;
    const fetchMock = mockApi({
      'GET /api/push/vapid-key': () => {
        order.push('vapid');
        return { status: 200, body: { publicKey: VAPID } };
      },
      'POST /api/push/subscribe': (init) => {
        posted = bodyOf(init);
        return { status: 201, body: { ok: true } };
      },
    });

    const p = subscribe();
    // Appel synchrone dans le gestionnaire du clic (exigence iOS).
    expect(env.requestPermission).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(p).resolves.toBe('subscribed');

    expect(order).toEqual(['permission', 'vapid']);
    const opts = env.pushManager.subscribe.mock.calls[0]![0];
    expect(opts.userVisibleOnly).toBe(true);
    expect(Array.from(opts.applicationServerKey as Uint8Array)).toEqual(Array.from(base64UrlToUint8Array(VAPID)));
    expect(posted).toEqual({ endpoint: FAKE_ENDPOINT, keys: FAKE_KEYS });
  });

  it('refus de la permission → erreur explicite, pas d’abonnement', async () => {
    const env = installFakePush({ permission: 'default', grant: 'denied' });
    const fetchMock = mockApi({});
    await expect(subscribe()).rejects.toThrow(/refusées/);
    expect(env.pushManager.subscribe).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('clé VAPID changée : l’ancien abonnement est remplacé', async () => {
    const env = installFakePush({ permission: 'granted', subscribed: true, subscriptionKey: new Uint8Array([1, 2, 3]) });
    const old = env.state.subscription!;
    mockApi({
      'GET /api/push/vapid-key': () => ({ status: 200, body: { publicKey: VAPID } }),
      'POST /api/push/subscribe': () => ({ status: 201, body: { ok: true } }),
    });
    await subscribe();
    expect(old.unsubscribe).toHaveBeenCalled();
    expect(env.pushManager.subscribe).toHaveBeenCalledTimes(1);
  });

  it('serveur sans VAPID (503) → message du serveur', async () => {
    installFakePush({ permission: 'granted' });
    mockApi({
      'GET /api/push/vapid-key': () => ({
        status: 503,
        body: { error: { code: 'PUSH_DISABLED', message: 'Notifications non configurées (clé VAPID absente).' } },
      }),
    });
    await expect(subscribe()).rejects.toThrow('Notifications non configurées (clé VAPID absente).');
  });

  it('unsubscribe : prévient le serveur puis désabonne le navigateur', async () => {
    const env = installFakePush({ permission: 'granted', subscribed: true });
    const sub = env.state.subscription!;
    let body: unknown = null;
    mockApi({
      'POST /api/push/unsubscribe': (init) => {
        body = bodyOf(init);
        return { status: 204 };
      },
    });
    await expect(unsubscribe()).resolves.toBe('not-subscribed');
    expect(body).toEqual({ endpoint: FAKE_ENDPOINT });
    expect(sub.unsubscribe).toHaveBeenCalled();
  });
});

describe('resyncSubscription', () => {
  it('renvoie l’abonnement local au serveur, une seule fois', async () => {
    installFakePush({ permission: 'granted', subscribed: true });
    const fetchMock = mockApi({ 'POST /api/push/subscribe': () => ({ status: 201, body: { ok: true } }) });
    await expect(resyncSubscription()).resolves.toBe(true);
    await expect(resyncSubscription()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('sans abonnement local : aucun appel', async () => {
    installFakePush({ permission: 'granted' });
    const fetchMock = mockApi({});
    await expect(resyncSubscription()).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
