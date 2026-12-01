/**
 * TOTP (RFC 6238 / RFC 4226) : HMAC-SHA-1, 6 chiffres, pas de 30 s, fenêtre ±1 pas, anti-rejeu par le dernier pas
 * accepté (`users.totp_last_step`). Implémenté avec node:crypto uniquement.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { base32Encode } from './crypto';

export const TOTP_PERIOD_S = 30;
export const TOTP_DIGITS = 6;
export const TOTP_ISSUER = 'FitWebApp';

/** Secret de 160 bits (recommandation RFC 4226), encodé en base32. */
export const generateTotpSecret = (): string => base32Encode(randomBytes(20));

/** HOTP (RFC 4226) : troncature dynamique d'un HMAC-SHA-1 du compteur. */
export function hotp(secret: Buffer, counter: number, digits = TOTP_DIGITS): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac('sha1', secret).update(msg).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  const bin =
    ((mac[offset]! & 0x7f) << 24) | ((mac[offset + 1]! & 0xff) << 16) | ((mac[offset + 2]! & 0xff) << 8) | (mac[offset + 3]! & 0xff);
  return String(bin % 10 ** digits).padStart(digits, '0');
}

/** Pas TOTP de l'instant `ms` (époque Unix). */
export const totpStep = (ms: number): number => Math.floor(ms / 1000 / TOTP_PERIOD_S);

/** Code TOTP à l'instant `ms`. */
export const totpAt = (secret: Buffer, ms: number, digits = TOTP_DIGITS): string => hotp(secret, totpStep(ms), digits);

/**
 * Vérifie `code` dans la fenêtre [pas-1, pas+1]. Renvoie le pas accepté, ou null. Un pas inférieur ou égal à
 * `lastStep` (déjà utilisé) est refusé : un code ne sert qu'une fois.
 */
export function verifyTotp(secret: Buffer, code: string, ms: number, lastStep: number | null): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(ms);
  let accepted: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    // Pas de sortie anticipée : le temps de calcul ne dépend pas du pas qui correspond.
    const match = timingSafeEqual(Buffer.from(hotp(secret, step)), Buffer.from(code));
    if (match && accepted === null && (lastStep === null || step > lastStep)) accepted = step;
  }
  return accepted;
}

/** URI `otpauth://` pour les applications d'authentification (QR code généré côté client). */
export function otpauthUri(username: string, secret: string): string {
  const label = `${TOTP_ISSUER}:${encodeURIComponent(username)}`;
  const params = new URLSearchParams({
    secret,
    issuer: TOTP_ISSUER,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_S),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}
