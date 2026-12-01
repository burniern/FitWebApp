/**
 * Primitives cryptographiques (node:crypto uniquement) : jetons aléatoires, empreintes, base32 (RFC 4648),
 * chiffrement AES-256-GCM des secrets stockés en base, poivre HMAC dérivé de APP_ENCRYPTION_KEY.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Jeton opaque de 256 bits (base64url, 43 caractères). */
export const randomToken = (): string => randomBytes(32).toString('base64url');

export const sha256 = (value: string | Buffer): Buffer => createHash('sha256').update(value).digest();
export const sha256Hex = (value: string): string => sha256(value).toString('hex');

/** Égalité en temps constant de deux chaînes (comparaison de leurs empreintes, longueur fixe). */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

// ───────────── Base32 (RFC 4648, sans remplissage) ─────────────

export const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Décode du base32 (insensible à la casse, espaces et « = » ignorés). Lève une erreur si invalide. */
export function base32Decode(input: string): Buffer {
  const clean = input.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) throw new Error('Base32 invalide');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

// ───────────── Chiffrement des secrets (AES-256-GCM) ─────────────

const ENC_PREFIX = 'v1';

/**
 * Chiffre `plaintext` avec la clé de l'application. `context` (ex. « totp:12 ») est authentifié (AAD) : un secret
 * copié sur une autre ligne de la base ne se déchiffre plus. Format : `v1.<iv>.<tag>.<chiffré>` (base64url).
 */
export function encryptSecret(key: Buffer, plaintext: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [ENC_PREFIX, iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

/** Déchiffre un secret ; lève une erreur si la clé, le contexte ou le contenu ne correspondent pas. */
export function decryptSecret(key: Buffer, payload: string, context: string): string {
  const [prefix, iv, tag, ct] = payload.split('.');
  if (prefix !== ENC_PREFIX || !iv || !tag || ct === undefined) throw new Error('Secret chiffré invalide');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
}

/** Clé dérivée (HMAC-SHA-256) de la clé de l'application, pour un usage donné (séparation des domaines). */
export function deriveKey(key: Buffer, purpose: string): Buffer {
  return createHmac('sha256', key).update(`fitwebapp:${purpose}:v1`).digest();
}

/** HMAC-SHA-256 hexadécimal. */
export const hmacHex = (key: Buffer, value: string): string => createHmac('sha256', key).update(value, 'utf8').digest('hex');
