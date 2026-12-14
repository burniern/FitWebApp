import { vi } from 'vitest';
import type { AiFeature, AiFeatureStatus, AuthUser, MeResponse, UserPreferences } from '@shared/types';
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
    email: 'lea@example.ch',
    email_verified: true,
    supporter_until: null,
    ...overrides,
  };
}

/** Capacité IA d'une fonction (disponible par défaut, palier gratuit). */
export function aiStatusFixture(overrides: Partial<AiFeatureStatus> = {}): AiFeatureStatus {
  return {
    available: true,
    tier: 'free',
    used: 1,
    limit: 3,
    period: 'week',
    resets_at: '2026-12-07T23:00:00Z',
    reason: null,
    ...overrides,
  };
}

export function aiFeaturesFixture(
  overrides: Partial<Record<AiFeature, Partial<AiFeatureStatus>>> = {},
): Record<AiFeature, AiFeatureStatus> {
  return {
    photo: aiStatusFixture(overrides.photo),
    program: aiStatusFixture({ limit: 1, used: 0, period: 'month', resets_at: '2026-12-31T23:00:00Z', ...overrides.program }),
  };
}

/** Préférences par défaut des tests : français, Suisse, métrique, thème automatique. */
export function preferencesFixture(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return {
    locale: 'fr',
    region: 'CH',
    timezone: 'Europe/Zurich',
    unit_system: 'metric',
    energy_unit: 'kcal',
    theme: 'auto',
    comfort: false,
    meals: [
      { key: 'breakfast', label: null, enabled: true, share: 0.25 },
      { key: 'lunch', label: null, enabled: true, share: 0.35 },
      { key: 'dinner', label: null, enabled: true, share: 0.3 },
      { key: 'snack', label: null, enabled: true, share: 0.1 },
    ],
    donation_prompts: true,
    fasting: false,
    activity_to_target: false,
    badges: true,
    voice_input: false,
    tour_done: true,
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
    ai_features: aiFeaturesFixture(),
    needs_email_verification: false,
    needs_consent: false,
    preferences: preferencesFixture(),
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
