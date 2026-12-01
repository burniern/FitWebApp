import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiErrorClass, setUnauthorizedHandler } from './client';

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
