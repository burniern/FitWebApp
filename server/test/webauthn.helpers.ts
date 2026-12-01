/**
 * Authentificateur WebAuthn simulé (tests) : fabrique de vraies réponses d'enregistrement (attestation « none »)
 * et d'authentification (ES256), vérifiées par @simplewebauthn/server comme celles d'un iPhone.
 */
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { isoCBOR } from '@simplewebauthn/server/helpers';
import type { WebAuthnJSON } from '../../shared/types';

const b64url = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest();

export interface FakeAuthenticatorOptions {
  origin?: string;
  rpId?: string;
  /** Vérification de l'utilisateur (Face ID) effectuée. */
  userVerified?: boolean;
  /** Passkey synchronisée (trousseau iCloud). */
  backedUp?: boolean;
}

export class FakeAuthenticator {
  readonly credentialId: Buffer = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cose: Uint8Array;
  counter = 0;
  userHandle: string | null = null;
  origin: string;
  rpId: string;
  userVerified: boolean;
  backedUp: boolean;

  constructor(opts: FakeAuthenticatorOptions = {}) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.cose = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2], // kty : EC2
        [3, -7], // alg : ES256
        [-1, 1], // crv : P-256
        [-2, Buffer.from(jwk.x!, 'base64url')],
        [-3, Buffer.from(jwk.y!, 'base64url')],
      ]),
    );
    this.origin = opts.origin ?? 'http://localhost:3000';
    this.rpId = opts.rpId ?? 'localhost';
    this.userVerified = opts.userVerified ?? true;
    this.backedUp = opts.backedUp ?? true;
  }

  get id(): string {
    return b64url(this.credentialId);
  }

  private flags(attested: boolean): number {
    let f = 0x01; // UP
    if (this.userVerified) f |= 0x04; // UV
    if (this.backedUp) f |= 0x08 | 0x10; // BE + BS
    if (attested) f |= 0x40; // AT
    return f;
  }

  private authData(attested: boolean): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const parts: Buffer[] = [sha256(this.rpId), Buffer.from([this.flags(attested)]), counter];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(this.credentialId.length);
      parts.push(Buffer.alloc(16), len, this.credentialId, Buffer.from(this.cose));
    }
    return Buffer.concat(parts);
  }

  /** Réponse à `navigator.credentials.create()` pour les options du serveur. */
  register(options: WebAuthnJSON, overrides: { challenge?: string; origin?: string } = {}): WebAuthnJSON {
    const user = options.user as { id: string };
    this.userHandle = user.id;
    const clientData = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: overrides.challenge ?? (options.challenge as string),
        origin: overrides.origin ?? this.origin,
        crossOrigin: false,
      }),
    );
    const attestationObject = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, never>>([
        ['fmt', 'none'],
        ['attStmt', new Map<string, never>()],
        ['authData', new Uint8Array(this.authData(true))],
      ] as Array<[string, string | Uint8Array | Map<string, never>]>),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64url(clientData),
        attestationObject: b64url(attestationObject),
        transports: ['internal', 'hybrid'],
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }

  /** Réponse à `navigator.credentials.get()` (incrémente le compteur sauf `counter` imposé). */
  authenticate(options: WebAuthnJSON, overrides: { challenge?: string; origin?: string; counter?: number } = {}): WebAuthnJSON {
    this.counter = overrides.counter ?? this.counter + 1;
    const clientData = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: overrides.challenge ?? (options.challenge as string),
        origin: overrides.origin ?? this.origin,
        crossOrigin: false,
      }),
    );
    const authData = this.authData(false);
    const signature = sign('sha256', Buffer.concat([authData, sha256(clientData)]), this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key',
      response: {
        clientDataJSON: b64url(clientData),
        authenticatorData: b64url(authData),
        signature: b64url(signature),
        ...(this.userHandle ? { userHandle: this.userHandle } : {}),
      },
      clientExtensionResults: {},
      authenticatorAttachment: 'platform',
    };
  }
}
