/**
 * Codes de secours (docs/SECURITE.md §3) : 10 codes `XXXX-XXXX` (base32, 40 bits), stockés sous forme
 * HMAC-SHA-256 avec un poivre dérivé de APP_ENCRYPTION_KEY, usage unique, régénérables.
 */
import { randomBytes } from 'node:crypto';
import { get, run, transaction, type Db } from '../db/index';
import { BASE32_ALPHABET, deriveKey, hmacHex } from './crypto';

export const RECOVERY_CODE_COUNT = 10;

function generateCode(): string {
  const bytes = randomBytes(5); // 40 bits → 8 caractères base32
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = '';
  for (let i = 7; i >= 0; i--) out += BASE32_ALPHABET[Number((value >> BigInt(i * 5)) & 31n)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/** Normalise une saisie (`abcd efgh`, `ABCD-EFGH`) ; null si ce n'est pas un code possible. */
export function normalizeRecoveryCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[\s-]/g, '');
  if (!/^[A-Z2-7]{8}$/.test(raw)) return null;
  return raw;
}

const hashCode = (encryptionKey: Buffer, normalized: string) => hmacHex(deriveKey(encryptionKey, 'recovery-pepper'), normalized);

/** Remplace les codes de l'utilisateur par 10 nouveaux codes, renvoyés en clair (affichage unique). */
export function regenerateRecoveryCodes(db: Db, encryptionKey: Buffer, userId: number, nowIso: string): string[] {
  const codes = new Set<string>();
  while (codes.size < RECOVERY_CODE_COUNT) codes.add(generateCode());
  transaction(db, () => {
    run(db, 'DELETE FROM recovery_codes WHERE user_id = ?', userId);
    for (const c of codes) {
      run(
        db,
        'INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)',
        userId,
        hashCode(encryptionKey, normalizeRecoveryCode(c)!),
        nowIso,
      );
    }
  });
  return [...codes];
}

/** Consomme un code (usage unique). Vrai si le code était valide et inutilisé. */
export function consumeRecoveryCode(db: Db, encryptionKey: Buffer, userId: number, input: string, nowIso: string): boolean {
  const normalized = normalizeRecoveryCode(input);
  if (!normalized) return false;
  return (
    run(
      db,
      'UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL',
      nowIso,
      userId,
      hashCode(encryptionKey, normalized),
    ).changes === 1
  );
}

export function recoveryCodesLeft(db: Db, userId: number): number {
  return get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL', userId)!.n;
}
