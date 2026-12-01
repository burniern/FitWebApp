import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ACCESS_DENIED_MESSAGE,
  api,
  ApiErrorClass,
  CSRF_HEADER,
  CSRF_MESSAGE,
  parseRetryAfter,
  rateLimitMessage,
  REAUTH_CANCELLED_MESSAGE,
  setReauthHandler,
  setUnauthorizedHandler,
} from './client';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('api()', () => {
  const onUnauthorized = vi.fn();
  beforeEach(() => {
    setUnauthorizedHandler(onUnauthorized);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    onUnauthorized.mockReset();
  });

  it('envoie du JSON avec les cookies et renvoie la réponse', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api('POST', '/api/auth/login', { password: 'x' })).resolves.toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/auth/login');
    expect(init.credentials).toBe('include');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"password":"x"}');
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json');
  });

  it('renvoie undefined sur 204', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await expect(api('POST', '/api/auth/logout')).resolves.toBeUndefined();
  });

  it('transforme une erreur API en ApiErrorClass avec le message français', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(404, { error: { code: 'NOT_FOUND', message: 'Aliment introuvable.' } })),
    );
    const err = await api('GET', '/api/foods/1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiErrorClass);
    expect(err).toMatchObject({ code: 'NOT_FOUND', message: 'Aliment introuvable.', status: 404 });
  });

  it('réseau indisponible → code NETWORK', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    await expect(api('GET', '/api/health')).rejects.toMatchObject({
      code: 'NETWORK',
      message: 'Pas de connexion réseau',
    });
  });

  it('401 hors /api/auth/* déclenche la redirection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Non connecté.' } })),
    );
    await expect(api('GET', '/api/profile')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('401 sur /api/auth/* ne redirige pas', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'Mot de passe incorrect.' } })),
    );
    await expect(api('POST', '/api/auth/login', { password: 'x' })).rejects.toMatchObject({
      message: 'Mot de passe incorrect.',
    });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it('réponse non JSON → message de repli français', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('Bad Gateway', { status: 502 })));
    await expect(api('GET', '/api/health')).rejects.toMatchObject({ code: 'INTERNAL', status: 502 });
  });
});

describe('api() — sécurité (phase 7)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    setReauthHandler(null);
  });

  it('ajoute l’en-tête anti-CSRF sur toute requête non GET (JSON et multipart), pas sur GET', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(200, {}));
    vi.stubGlobal('fetch', fetchMock);
    await api('GET', '/api/profile');
    await api('POST', '/api/weights', { weight_kg: 70 });
    const form = new FormData();
    form.append('photo', new Blob(['x']), 'p.jpg');
    await api('POST', '/api/ai/analyze-photo', form);
    await api('PUT', '/api/profile', {});
    await api('PATCH', '/api/account/passkeys/a', { name: 'x' });
    await api('DELETE', '/api/weights/1');
    const headers = fetchMock.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers));
    expect(headers[0]?.get(CSRF_HEADER)).toBeNull();
    for (const h of headers.slice(1)) expect(h.get('X-FW-Requested-With')).toBe('fitwebapp');
    // multipart : pas de Content-Type forcé (le navigateur ajoute la frontière).
    expect(headers[2]?.get('Content-Type')).toBeNull();
  });

  it('403 CSRF et ACCESS_DENIED → messages clairs', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(403, { error: { code: 'CSRF', message: 'x' } })));
    await expect(api('POST', '/api/weights', {})).rejects.toMatchObject({ code: 'CSRF', message: CSRF_MESSAGE });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(jsonResponse(403, { error: { code: 'ACCESS_DENIED', message: 'x' } })));
    await expect(api('GET', '/api/profile')).rejects.toMatchObject({ code: 'ACCESS_DENIED', message: ACCESS_DENIED_MESSAGE });
  });

  it('429 avec Retry-After → « réessayez dans X min »', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Trop de tentatives.' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '125' },
        }),
      ),
    );
    await expect(api('POST', '/api/auth/login', {})).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfter: 125,
      message: 'Trop de tentatives, réessayez dans 3 min.',
    });
    expect(rateLimitMessage(30)).toBe('Trop de tentatives, réessayez dans 1 min.');
    expect(parseRetryAfter('Wed, 01 Dec 2026 10:05:00 GMT', Date.parse('2026-12-01T10:00:00Z'))).toBe(300);
  });

  it('REAUTH_REQUIRED → une seule feuille pour des requêtes simultanées, puis rejeu', async () => {
    let reauthed = false;
    const fetchMock = vi.fn().mockImplementation(async () =>
      reauthed ? jsonResponse(200, { ok: true }) : jsonResponse(403, { error: { code: 'REAUTH_REQUIRED', message: 'x' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const handler = vi.fn(async () => {
      reauthed = true;
      return true;
    });
    setReauthHandler(handler);
    const results = await Promise.all([api('DELETE', '/api/account/sessions/a'), api('GET', '/api/admin/users')]);
    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('REAUTH_REQUIRED annulé → erreur claire, pas de rejeu ; jamais de boucle sur /api/auth/*', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => jsonResponse(403, { error: { code: 'REAUTH_REQUIRED', message: 'x' } }));
    vi.stubGlobal('fetch', fetchMock);
    const handler = vi.fn(async () => false);
    setReauthHandler(handler);
    await expect(api('DELETE', '/api/account')).rejects.toMatchObject({ code: 'REAUTH_REQUIRED', message: REAUTH_CANCELLED_MESSAGE });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(api('POST', '/api/auth/reauth', {})).rejects.toMatchObject({ code: 'REAUTH_REQUIRED' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('401 sur les routes publiques d’invitation ne redirige pas', async () => {
    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(401, { error: { code: 'UNAUTHORIZED', message: 'x' } })));
    await expect(api('GET', '/api/invitations/abc')).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
