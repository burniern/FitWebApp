/** Phase 13 : deux changements rapides de préférences ne s'écrasent pas (séquencement + dernière réponse). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { UserPreferences } from '@shared/types';
import { createQueryClient } from '../App';
import { getPreferences } from '../lib/preferences';
import { preferencesFixture } from '../test/accountFixtures';
import { json } from '../test/mockApi';
import { resetPreferenceQueueForTests, useSavePreferences } from './preferences';

vi.mock('../lib/pwa', () => ({ setupPwa: vi.fn(), consumeUpdateFlag: () => false }));

interface Pending {
  patch: Partial<UserPreferences>;
  resolve: (r: Response) => void;
}

let server: UserPreferences;
let pending: Pending[];
let started: number;

beforeEach(() => {
  resetPreferenceQueueForTests();
  server = preferencesFixture();
  pending = [];
  started = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((resolve) => {
          started++;
          pending.push({ patch: JSON.parse(String(init?.body)) as Partial<UserPreferences>, resolve });
        }),
    ),
  );
});
afterEach(() => vi.unstubAllGlobals());

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={createQueryClient()}>{children}</QueryClientProvider>
);

/** Le serveur applique la requête en attente la plus ancienne. */
async function answer(status = 200) {
  const p = pending.shift()!;
  if (status === 200) server = { ...server, ...p.patch };
  await act(async () => {
    p.resolve(status === 200 ? json(200, server) : json(status, { error: { code: 'X', message: 'Erreur.' } }));
  });
}

describe('useSavePreferences', () => {
  it('requêtes séquencées : la réponse du 1er changement ne défait pas le 2e', async () => {
    const { result } = renderHook(() => useSavePreferences(), { wrapper });
    act(() => {
      result.current.mutate({ theme: 'light' });
      result.current.mutate({ comfort: true });
    });
    expect(getPreferences()).toMatchObject({ theme: 'light', comfort: true });
    // La 2e requête n'est envoyée qu'après la réponse de la 1re.
    await waitFor(() => expect(started).toBe(1));
    await answer();
    expect(getPreferences()).toMatchObject({ theme: 'light', comfort: true });
    await waitFor(() => expect(started).toBe(2));
    await answer();
    await waitFor(() => expect(getPreferences()).toMatchObject({ theme: 'light', comfort: true }));
    expect(server).toMatchObject({ theme: 'light', comfort: true });
  });

  it('échec du 1er : seuls ses champs reviennent en arrière, le 2e est conservé', async () => {
    const before = getPreferences().theme;
    const { result } = renderHook(() => useSavePreferences(), { wrapper });
    act(() => {
      result.current.mutate({ theme: before === 'dark' ? 'light' : 'dark' });
      result.current.mutate({ comfort: true });
    });
    await waitFor(() => expect(started).toBe(1));
    await answer(500);
    await waitFor(() => expect(getPreferences().theme).toBe(before));
    expect(getPreferences().comfort).toBe(true);
    await waitFor(() => expect(started).toBe(2));
    await answer();
    await waitFor(() => expect(getPreferences()).toMatchObject({ theme: before, comfort: true }));
  });

  it('même champ modifié deux fois : l’échec du 1er ne restaure pas l’ancienne valeur', async () => {
    const { result } = renderHook(() => useSavePreferences(), { wrapper });
    act(() => {
      result.current.mutate({ theme: 'light' });
      result.current.mutate({ theme: 'dark' });
    });
    await waitFor(() => expect(started).toBe(1));
    await answer(500);
    expect(getPreferences().theme).toBe('dark');
    await waitFor(() => expect(started).toBe(2));
    await answer();
    await waitFor(() => expect(getPreferences().theme).toBe('dark'));
  });
});
