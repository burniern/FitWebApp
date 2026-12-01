/**
 * Mots de passe (docs/SECURITE.md §3) : scrypt (N=2^17, r=8, p=1, sel 16 octets, sortie 64 octets), format
 * `scrypt$N$r$p$sel$hash` (base64), au plus 2 calculs simultanés, comparaison en temps constant, calcul factice
 * pour les comptes inconnus (anti-énumération). Politique NIST : 12 à 128 caractères, refus des 10 000 mots de
 * passe les plus courants et des mots de passe contenant le nom d'utilisateur, aucune règle de composition.
 */
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SEED_DIR } from '../paths';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const DEFAULT_SCRYPT_COST = 2 ** 17;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
/** Borne des paramètres lus en base (protège d'une valeur aberrante). */
const MAX_COST = 2 ** 20;

function scrypt(password: Buffer, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Sémaphore simple : limite le nombre de calculs coûteux en parallèle (mémoire du conteneur). */
class Semaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  constructor(private readonly max: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/** Normalisation Unicode (NFKC, recommandation NIST SP 800-63B). */
const normalize = (password: string): Buffer => Buffer.from(password.normalize('NFKC'), 'utf8');

interface ParsedHash {
  N: number;
  r: number;
  p: number;
  salt: Buffer;
  hash: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![N, r, p].every(Number.isInteger) || N < 2 || N > MAX_COST || (N & (N - 1)) !== 0 || r < 1 || r > 32 || p < 1 || p > 16) {
    return null;
  }
  const salt = Buffer.from(parts[4]!, 'base64');
  const hash = Buffer.from(parts[5]!, 'base64');
  if (salt.length < 8 || hash.length < 32) return null;
  return { N, r, p, salt, hash };
}

const maxmem = (N: number, r: number, p: number) => 128 * N * r * p + 64 * 1024 * 1024;

export class PasswordHasher {
  private readonly semaphore: Semaphore;

  /** `cost` : paramètre N de scrypt (puissance de 2). Les tests utilisent une valeur réduite. */
  constructor(
    readonly cost: number = DEFAULT_SCRYPT_COST,
    maxConcurrent = 2,
  ) {
    this.semaphore = new Semaphore(maxConcurrent);
  }

  private derive(password: Buffer, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
    return this.semaphore.run(() => scrypt(password, salt, keylen, { N, r, p, maxmem: maxmem(N, r, p) }));
  }

  async hash(password: string): Promise<string> {
    const salt = randomBytes(SALT_BYTES);
    const key = await this.derive(normalize(password), salt, this.cost, SCRYPT_R, SCRYPT_P, KEY_BYTES);
    return ['scrypt', this.cost, SCRYPT_R, SCRYPT_P, salt.toString('base64'), key.toString('base64')].join('$');
  }

  /**
   * Vérifie un mot de passe. `stored` null (compte inconnu, sans mot de passe) : calcul factice de même coût,
   * résultat toujours faux (même durée qu'un vrai échec).
   */
  async verify(password: string, stored: string | null): Promise<boolean> {
    const parsed = stored ? parseHash(stored) : null;
    if (!parsed) {
      await this.derive(normalize(password), randomBytes(SALT_BYTES), this.cost, SCRYPT_R, SCRYPT_P, KEY_BYTES);
      return false;
    }
    const key = await this.derive(normalize(password), parsed.salt, parsed.N, parsed.r, parsed.p, parsed.hash.length);
    return timingSafeEqual(key, parsed.hash);
  }

  /** Le hachage stocké utilise des paramètres plus faibles que ceux en vigueur (à recalculer après connexion). */
  needsRehash(stored: string): boolean {
    const parsed = parseHash(stored);
    return !parsed || parsed.N < this.cost || parsed.r !== SCRYPT_R || parsed.p !== SCRYPT_P;
  }
}

// ───────────── Politique ─────────────

export const COMMON_PASSWORDS_FILE = join(SEED_DIR, 'common-passwords.txt');
let common: Set<string> | null = null;

/** Liste des mots de passe courants (chargée à la première utilisation, en minuscules). */
export function commonPasswords(): Set<string> {
  if (!common) {
    common = new Set(
      readFileSync(COMMON_PASSWORDS_FILE, 'utf8')
        .split('\n')
        .map((l) => l.replace(/\r$/, ''))
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => l.toLowerCase()),
    );
  }
  return common;
}

/** Message d'erreur français si le mot de passe ne respecte pas la politique, sinon null. */
export function passwordPolicyError(password: string, username: string | null): string | null {
  const length = [...password.normalize('NFKC')].length;
  if (length < PASSWORD_MIN_LENGTH) return `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`;
  if (length > PASSWORD_MAX_LENGTH) return `Le mot de passe doit contenir au plus ${PASSWORD_MAX_LENGTH} caractères.`;
  const lower = password.toLowerCase();
  if (username && username.length >= 3 && lower.includes(username.toLowerCase())) {
    return 'Le mot de passe ne doit pas contenir votre nom d’utilisateur.';
  }
  if (commonPasswords().has(lower)) {
    return 'Ce mot de passe fait partie des mots de passe les plus courants : choisissez-en un autre.';
  }
  return null;
}
