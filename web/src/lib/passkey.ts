/**
 * Passkeys (WebAuthn) via @simplewebauthn/browser : connexion (découvrable, sans nom d'utilisateur, avec
 * remplissage automatique « conditional UI » si disponible), enregistrement, réauthentification.
 * Les options sont récupérées auprès du serveur (`{ options, flow }`) et la réponse lui est renvoyée telle quelle.
 */
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type {
  MeResponse,
  PasskeyInfo,
  PasskeyOptionsResponse,
  PasskeyRegisteredResponse,
  PasskeyVerifyRequest,
  WebAuthnJSON,
} from '@shared/types';
import { api, isApiError } from '../api/client';

/** Indirection injectable (tests : WebAuthn simulé). */
export interface WebAuthnDriver {
  supported(): boolean;
  autofillSupported(): Promise<boolean>;
  authenticate(options: WebAuthnJSON, autofill?: boolean): Promise<WebAuthnJSON>;
  register(options: WebAuthnJSON): Promise<WebAuthnJSON>;
  cancel(): void;
}

export const browserDriver: WebAuthnDriver = {
  supported: () => {
    try {
      return browserSupportsWebAuthn();
    } catch {
      return false;
    }
  },
  autofillSupported: async () => {
    try {
      return await browserSupportsWebAuthnAutofill();
    } catch {
      return false;
    }
  },
  authenticate: async (options, autofill = false) =>
    (await startAuthentication({
      optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
      useBrowserAutofill: autofill,
    })) as unknown as WebAuthnJSON,
  register: async (options) =>
    (await startRegistration({
      optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
    })) as unknown as WebAuthnJSON,
  cancel: () => WebAuthnAbortService.cancelCeremony(),
};

let driver: WebAuthnDriver = browserDriver;

/** Réservé aux tests. */
export function setWebAuthnDriver(d: WebAuthnDriver | null): void {
  driver = d ?? browserDriver;
}

export const passkeysSupported = (): boolean => driver.supported();
export const passkeyAutofillSupported = (): Promise<boolean> => driver.autofillSupported();
export const cancelPasskeyCeremony = (): void => driver.cancel();

// ───────────── Erreurs ─────────────

export const PASSKEY_CANCELLED_MESSAGE = 'Opération annulée. Réessayez quand vous êtes prêt.';
export const PASSKEY_UNSUPPORTED_MESSAGE =
  'Cet appareil ou ce navigateur ne prend pas en charge les passkeys. Utilisez un mot de passe.';

/** Nom d'erreur DOM ou code WebAuthnError. */
function errorName(e: unknown): string | null {
  if (e instanceof WebAuthnError) return e.code;
  if (e instanceof Error) return e.name;
  if (typeof e === 'object' && e !== null && 'name' in e && typeof (e as { name: unknown }).name === 'string') {
    return (e as { name: string }).name;
  }
  return null;
}

/** L'utilisateur a fermé la fenêtre Face ID / passkey (ou une autre cérémonie l'a remplacée). */
export function isPasskeyCancel(e: unknown): boolean {
  const name = errorName(e);
  return name === 'ERROR_CEREMONY_ABORTED' || name === 'AbortError' || name === 'NotAllowedError';
}

/** Message français pour une erreur de cérémonie WebAuthn ou d'API. */
export function passkeyErrorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  const name = errorName(e);
  switch (name) {
    case 'ERROR_CEREMONY_ABORTED':
    case 'AbortError':
      return PASSKEY_CANCELLED_MESSAGE;
    case 'NotAllowedError':
      return 'Opération annulée ou délai dépassé. Réessayez.';
    case 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED':
    case 'InvalidStateError':
      return 'Une passkey de cet appareil est déjà enregistrée pour ce compte.';
    case 'ERROR_AUTHENTICATOR_MISSING_DISCOVERABLE_CREDENTIAL_SUPPORT':
    case 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT':
    case 'ERROR_AUTHENTICATOR_NO_SUPPORTED_PUBKEYCREDPARAMS_ALG':
    case 'NotSupportedError':
      return 'Cet appareil n’est pas compatible avec les passkeys de FitWebApp (Face ID, Touch ID ou code de l’appareil requis).';
    case 'ERROR_INVALID_DOMAIN':
    case 'ERROR_INVALID_RP_ID':
    case 'SecurityError':
      return 'Les passkeys ne fonctionnent qu’à l’adresse officielle de l’application, en HTTPS.';
    default:
      return 'La passkey n’a pas pu être utilisée. Réessayez ou utilisez un mot de passe.';
  }
}

// ───────────── Flux ─────────────

/** Options de connexion (défi à usage unique, 5 min). */
export const fetchLoginOptions = () => api<PasskeyOptionsResponse>('POST', '/api/auth/passkey/login/options', {});

/**
 * Connexion par passkey découvrable. `prepared` : options déjà récupérées (évite un aller-retour réseau entre
 * le toucher et l'appel WebAuthn, ce que Safari iOS n'aime pas). `autofill` : conditional UI.
 */
export async function loginWithPasskey(opts: { prepared?: PasskeyOptionsResponse; autofill?: boolean } = {}): Promise<MeResponse> {
  const { options, flow } = opts.prepared ?? (await fetchLoginOptions());
  const response = await driver.authenticate(options, opts.autofill ?? false);
  const body: PasskeyVerifyRequest = { flow, response };
  return api<MeResponse>('POST', '/api/auth/passkey/login/verify', body);
}

/** Réauthentification (mode sensible) par passkey. */
export async function reauthWithPasskey(prepared?: PasskeyOptionsResponse): Promise<void> {
  const { options, flow } = prepared ?? (await api<PasskeyOptionsResponse>('POST', '/api/auth/reauth/passkey/options', {}));
  const response = await driver.authenticate(options, false);
  const body: PasskeyVerifyRequest = { flow, response };
  await api<MeResponse>('POST', '/api/auth/reauth/passkey/verify', body);
}

/**
 * Résultat de `POST /api/account/passkeys/verify` (`PasskeyRegisteredResponse`) : la passkey créée et, si c'était
 * la première méthode 2FA, les codes de secours (affichés une seule fois), sinon null.
 */
export interface PasskeyRegistrationResult {
  passkey: PasskeyInfo;
  recovery_codes: string[] | null;
}

export function toRegistrationResult(res: PasskeyRegisteredResponse): PasskeyRegistrationResult {
  return { passkey: res.passkey, recovery_codes: res.recovery_codes?.length ? res.recovery_codes : null };
}

/** Enregistre une nouvelle passkey pour le compte connecté (réauthentification gérée par le client API). */
export async function registerPasskey(name: string): Promise<PasskeyRegistrationResult> {
  const { options, flow } = await api<PasskeyOptionsResponse>('POST', '/api/account/passkeys/options', {});
  const response = await driver.register(options);
  const body: PasskeyVerifyRequest = { flow, response, name };
  return toRegistrationResult(await api<PasskeyRegisteredResponse>('POST', '/api/account/passkeys/verify', body));
}

/** Nom proposé pour une nouvelle passkey (« iPhone », « Mac »…), d'après le navigateur. */
export function defaultPasskeyName(userAgent: string = typeof navigator !== 'undefined' ? navigator.userAgent : ''): string {
  if (/iPhone/.test(userAgent)) return 'iPhone';
  if (/iPad/.test(userAgent)) return 'iPad';
  if (/Android/.test(userAgent)) return 'Android';
  if (/Macintosh|Mac OS X/.test(userAgent)) return 'Mac';
  if (/Windows/.test(userAgent)) return 'PC Windows';
  return 'Mon appareil';
}
