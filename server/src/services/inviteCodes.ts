/**
 * Codes d'invitation à usages multiples (phase 10, inscription « sur invitation uniquement ») : code
 * `XXXX-XXXX-XXXX` (base32, 60 bits) affiché une seule fois, stocké en HMAC-SHA-256 (poivre dérivé de
 * APP_ENCRYPTION_KEY), usages restants, expiration, révocable. Les essais de codes invalides comptent dans la
 * limitation par IP (famille « token »).
 */
import { randomBytes } from 'node:crypto';
import type { InviteCodeInfo } from '../../../shared/types';
import { all, get, run, type Db } from '../db/index';
import { BASE32_ALPHABET, deriveKey, hmacHex } from './crypto';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface InviteCodeRow {
  id: number;
  code_hash: string;
  uses_total: number;
  uses_left: number;
  created_by: number | null;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

function generateCode(): string {
  const bytes = randomBytes(8);
  let value = 0n;
  for (const b of bytes) value = (value << 8n) | BigInt(b);
  let out = '';
  for (let i = 0; i < 12; i++) out += BASE32_ALPHABET[Number((value >> BigInt(i * 5)) & 31n)];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

/** Saisie normalisée (« abcd efgh-ijkl » → « ABCDEFGHIJKL »), null si impossible. */
export function normalizeInviteCode(input: string): string | null {
  const raw = input.toUpperCase().replace(/[\s-]/g, '');
  return /^[A-Z2-7]{12}$/.test(raw) ? raw : null;
}

const hashCode = (key: Buffer, normalized: string) => hmacHex(deriveKey(key, 'invite-code-pepper'), normalized);

export function toInviteCodeInfo(r: InviteCodeRow, code?: string): InviteCodeInfo {
  return {
    id: r.id,
    uses_total: r.uses_total,
    uses_left: r.uses_left,
    created_at: r.created_at,
    expires_at: r.expires_at,
    revoked: r.revoked_at !== null,
    ...(code ? { code } : {}),
  };
}

export function createInviteCode(
  db: Db,
  key: Buffer,
  now: Date,
  c: { uses: number; days: number; createdBy: number | null },
): { code: string; row: InviteCodeRow } {
  const code = generateCode();
  const { lastInsertRowid } = run(
    db,
    `INSERT INTO invite_codes (code_hash, uses_total, uses_left, created_by, created_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    hashCode(key, normalizeInviteCode(code)!),
    c.uses,
    c.uses,
    c.createdBy,
    now.toISOString(),
    new Date(now.getTime() + c.days * DAY_MS).toISOString(),
  );
  return { code, row: get<InviteCodeRow>(db, 'SELECT * FROM invite_codes WHERE id = ?', lastInsertRowid)! };
}

/** Code utilisable (usages restants, non expiré, non révoqué), sinon undefined. */
export function findValidInviteCode(db: Db, key: Buffer, now: Date, input: string): InviteCodeRow | undefined {
  const normalized = normalizeInviteCode(input);
  if (!normalized) return undefined;
  const row = get<InviteCodeRow>(db, 'SELECT * FROM invite_codes WHERE code_hash = ?', hashCode(key, normalized));
  if (!row || row.revoked_at || row.uses_left <= 0 || Date.parse(row.expires_at) <= now.getTime()) return undefined;
  return row;
}

/** Consomme un usage (atomique). Faux si le code est épuisé, révoqué ou expiré entre-temps. */
export function consumeInviteCode(db: Db, id: number, nowIso: string): boolean {
  return (
    run(
      db,
      'UPDATE invite_codes SET uses_left = uses_left - 1 WHERE id = ? AND uses_left > 0 AND revoked_at IS NULL AND expires_at > ?',
      id,
      nowIso,
    ).changes === 1
  );
}

export function listInviteCodes(db: Db): InviteCodeRow[] {
  return all<InviteCodeRow>(db, 'SELECT * FROM invite_codes ORDER BY id DESC LIMIT 200');
}
