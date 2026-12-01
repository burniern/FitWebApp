/**
 * Passkeys (WebAuthn) via @simplewebauthn/server (docs/SECURITE.md §3) : RP ID = hôte de PUBLIC_URL, origines =
 * PUBLIC_URL + EXTRA_ORIGINS, vérification de l'utilisateur obligatoire, identifiants découvrables obligatoires,
 * exclusion des credentials déjà enregistrés, compteur de signatures, état de sauvegarde (`backed_up`).
 * Les défis sont stockés côté serveur (`webauthn_challenges`), à usage unique, valables 5 minutes, et liés au flux
 * (et, pour l'enregistrement et la réauthentification, à l'utilisateur et à la session).
 */
import { randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { PasskeyInfo, WebAuthnJSON } from '../../../shared/types';
import type { Config } from '../config';
import { all, get, run, type Db } from '../db/index';
import { AppError } from '../errors';
import { randomToken, sha256Hex } from './crypto';
import type { UserRow } from './users';

export const CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const RP_NAME = 'FitWebApp';
export type ChallengePurpose = 'login' | 'register' | 'reauth';

export interface PasskeyRow {
  id: string;
  user_id: number;
  public_key: Uint8Array;
  counter: number;
  transports: string;
  device_type: string;
  backed_up: number;
  name: string;
  created_at: string;
  last_used_at: string | null;
}

export const rpIdOf = (config: Config): string => new URL(config.publicUrl).hostname;

export const toPasskeyInfo = (p: Pick<PasskeyRow, 'id' | 'name' | 'created_at' | 'last_used_at' | 'backed_up'>): PasskeyInfo => ({
  id: p.id,
  name: p.name,
  created_at: p.created_at,
  last_used_at: p.last_used_at,
  backed_up: p.backed_up === 1,
});

export function listPasskeys(db: Db, userId: number): PasskeyRow[] {
  return all<PasskeyRow>(db, 'SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at, rowid', userId);
}

const passkeyFailed = () => new AppError(401, 'UNAUTHORIZED', 'La passkey n’a pas pu être vérifiée. Réessayez.');
const expiredFlow = () => new AppError(401, 'UNAUTHORIZED', 'Demande de passkey expirée. Recommencez.');

// ───────────── Défis ─────────────

interface ChallengeRow {
  id: string;
  purpose: ChallengePurpose;
  challenge: string;
  user_id: number | null;
  session_id: string | null;
  expires_at: string;
}

function storeChallenge(
  db: Db,
  now: Date,
  c: { purpose: ChallengePurpose; challenge: string; userId: number | null; sessionId: string | null },
): string {
  const flow = randomToken();
  const iso = now.toISOString();
  run(db, 'DELETE FROM webauthn_challenges WHERE expires_at <= ?', iso);
  run(
    db,
    `INSERT INTO webauthn_challenges (id, purpose, challenge, user_id, session_id, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    sha256Hex(flow),
    c.purpose,
    c.challenge,
    c.userId,
    c.sessionId,
    iso,
    new Date(now.getTime() + CHALLENGE_TTL_MS).toISOString(),
  );
  return flow;
}

/** Consomme un défi (usage unique) : supprimé dès la lecture, même si la vérification échoue ensuite. */
function takeChallenge(db: Db, now: Date, flow: string, purpose: ChallengePurpose): ChallengeRow {
  const id = sha256Hex(flow);
  const row = get<ChallengeRow>(db, 'SELECT * FROM webauthn_challenges WHERE id = ? AND purpose = ?', id, purpose);
  if (!row) throw expiredFlow();
  run(db, 'DELETE FROM webauthn_challenges WHERE id = ?', id);
  if (Date.parse(row.expires_at) <= now.getTime()) throw expiredFlow();
  return row;
}

/** Nouveau défi aléatoire (base64url, 32 octets). */
const newChallenge = () => randomBytes(32).toString('base64url');

// ───────────── Enregistrement ─────────────

export async function registrationOptions(
  db: Db,
  config: Config,
  now: Date,
  user: UserRow,
  sessionId: string,
): Promise<{ options: WebAuthnJSON; flow: string }> {
  let handle = user.webauthn_user_id;
  if (!handle) {
    handle = randomBytes(32).toString('base64url');
    run(db, 'UPDATE users SET webauthn_user_id = ? WHERE id = ?', handle, user.id);
  }
  const existing = listPasskeys(db, user.id);
  const challenge = newChallenge();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rpIdOf(config),
    userName: user.username,
    userDisplayName: user.display_name,
    userID: Buffer.from(handle, 'base64url'),
    challenge,
    timeout: CHALLENGE_TTL_MS,
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: JSON.parse(p.transports) as string[] })),
    authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
  });
  const flow = storeChallenge(db, now, { purpose: 'register', challenge: options.challenge, userId: user.id, sessionId });
  return { options: options as unknown as WebAuthnJSON, flow };
}

/** Vérifie la réponse d'enregistrement et enregistre la passkey. */
export async function verifyRegistration(
  db: Db,
  config: Config,
  now: Date,
  user: UserRow,
  sessionId: string,
  flow: string,
  response: WebAuthnJSON,
  name: string,
): Promise<PasskeyRow> {
  const ch = takeChallenge(db, now, flow, 'register');
  if (ch.user_id !== user.id || ch.session_id !== sessionId) throw expiredFlow();
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON,
      expectedChallenge: ch.challenge,
      expectedOrigin: config.allowedOrigins,
      expectedRPID: rpIdOf(config),
      requireUserPresence: true,
      requireUserVerification: true,
    });
  } catch {
    throw new AppError(400, 'VALIDATION', 'La passkey n’a pas pu être enregistrée. Réessayez.');
  }
  if (!verified.verified) throw new AppError(400, 'VALIDATION', 'La passkey n’a pas pu être enregistrée. Réessayez.');
  const info = verified.registrationInfo;
  const cred = info.credential;
  if (get(db, 'SELECT 1 FROM passkeys WHERE id = ?', cred.id)) {
    throw new AppError(409, 'CONFLICT', 'Cette passkey est déjà enregistrée.');
  }
  const iso = now.toISOString();
  run(
    db,
    `INSERT INTO passkeys (id, user_id, public_key, counter, transports, device_type, backed_up, name, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    cred.id,
    user.id,
    Buffer.from(cred.publicKey),
    cred.counter,
    JSON.stringify(cred.transports ?? []),
    info.credentialDeviceType,
    info.credentialBackedUp ? 1 : 0,
    name,
    iso,
  );
  return get<PasskeyRow>(db, 'SELECT * FROM passkeys WHERE id = ?', cred.id)!;
}

// ───────────── Authentification ─────────────

/** Options de connexion (découvrable : aucune liste de credentials) ou de réauthentification (passkeys du compte). */
export async function authenticationOptions(
  db: Db,
  config: Config,
  now: Date,
  purpose: 'login' | 'reauth',
  user: { id: number; sessionId: string } | null,
): Promise<{ options: WebAuthnJSON; flow: string }> {
  const allow = user ? listPasskeys(db, user.id).map((p) => ({ id: p.id, transports: JSON.parse(p.transports) as string[] })) : [];
  if (user && allow.length === 0) throw new AppError(409, 'CONFLICT', 'Aucune passkey n’est enregistrée pour ce compte.');
  const options = await generateAuthenticationOptions({
    rpID: rpIdOf(config),
    challenge: newChallenge(),
    timeout: CHALLENGE_TTL_MS,
    userVerification: 'required',
    ...(allow.length ? { allowCredentials: allow } : {}),
  });
  const flow = storeChallenge(db, now, {
    purpose,
    challenge: options.challenge,
    userId: user?.id ?? null,
    sessionId: user?.sessionId ?? null,
  });
  return { options: options as unknown as WebAuthnJSON, flow };
}

/**
 * Vérifie une assertion. Connexion : la passkey désigne le compte. Réauthentification : elle doit appartenir au
 * compte et à la session qui ont demandé le défi. Met à jour compteur, date d'utilisation et état de sauvegarde.
 */
export async function verifyAuthentication(
  db: Db,
  config: Config,
  now: Date,
  purpose: 'login' | 'reauth',
  flow: string,
  response: WebAuthnJSON,
  expected: { userId: number; sessionId: string } | null,
): Promise<PasskeyRow> {
  const ch = takeChallenge(db, now, flow, purpose);
  if (expected && (ch.user_id !== expected.userId || ch.session_id !== expected.sessionId)) throw expiredFlow();
  const credentialId = typeof response.id === 'string' ? response.id : '';
  const passkey = credentialId ? get<PasskeyRow>(db, 'SELECT * FROM passkeys WHERE id = ?', credentialId) : undefined;
  if (!passkey || (expected && passkey.user_id !== expected.userId)) throw passkeyFailed();
  // Identifiant découvrable : le « user handle » renvoyé doit être celui du compte.
  const userHandle = (response.response as { userHandle?: unknown } | undefined)?.userHandle;
  if (typeof userHandle === 'string' && userHandle !== '') {
    const owner = get<{ webauthn_user_id: string | null }>(db, 'SELECT webauthn_user_id FROM users WHERE id = ?', passkey.user_id);
    if (owner?.webauthn_user_id !== userHandle) throw passkeyFailed();
  }
  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: ch.challenge,
      expectedOrigin: config.allowedOrigins,
      expectedRPID: rpIdOf(config),
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.public_key),
        counter: passkey.counter,
        transports: JSON.parse(passkey.transports) as string[],
      },
      requireUserVerification: true,
    });
  } catch {
    throw passkeyFailed();
  }
  if (!verified.verified) throw passkeyFailed();
  const info = verified.authenticationInfo;
  run(
    db,
    'UPDATE passkeys SET counter = ?, backed_up = ?, device_type = ?, last_used_at = ? WHERE id = ?',
    info.newCounter,
    info.credentialBackedUp ? 1 : 0,
    info.credentialDeviceType,
    now.toISOString(),
    passkey.id,
  );
  return passkey;
}
