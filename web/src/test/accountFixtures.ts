import { vi } from 'vitest';
import type { AuthUser, MeResponse } from '@shared/types';
import { setWebAuthnDriver, type WebAuthnDriver } from '../lib/passkey';

export function userFixture(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 1,
    username: 'lea',
    display_name: 'Léa',
    role: 'user',
    has_password: true,
    totp_enabled: true,
    passkey_count: 1,
    recovery_codes_left: 8,
    created_at: '2026-11-01T10:00:00Z',
    ...overrides,
  };
}

export function meFixture(overrides: Partial<Omit<MeResponse, 'user'>> & { user?: Partial<AuthUser> } = {}): MeResponse {
  const { user, ...rest } = overrides;
  return {
    authenticated: true,
    user: userFixture(user),
    onboarded: true,
    needs_2fa_setup: false,
    reauth_until: null,
    ai: { daily_limit: 40, used_today: 3, enabled: true },
    ...rest,
  };
}

export const UNAUTH = { error: { code: 'UNAUTHORIZED', message: 'Non authentifié.' } };
export const REAUTH = { error: { code: 'REAUTH_REQUIRED', message: 'Réauthentification requise.' } };

/** Authentificateur WebAuthn simulé (aucun appel à navigator.credentials). */
export function fakeWebAuthn(overrides: Partial<WebAuthnDriver> = {}) {
  const driver = {
    supported: vi.fn(() => true),
    autofillSupported: vi.fn(async () => false),
    authenticate: vi.fn(async () => ({ id: 'cred-1', type: 'public-key', response: { signature: 'sig' } })),
    register: vi.fn(async () => ({ id: 'cred-new', type: 'public-key', response: { attestationObject: 'att' } })),
    cancel: vi.fn(),
    ...overrides,
  };
  setWebAuthnDriver(driver);
  return driver;
}

/** En-têtes d'un appel `fetch` simulé. */
export const headersOf = (init: RequestInit | undefined) => new Headers(init?.headers);
