/** Primitives d'authentification : TOTP (vecteurs RFC 6238), base32, chiffrement, scrypt, politique, codes de secours. */
import { describe, expect, it } from 'vitest';
import { migrate } from '../src/db/migrate';
import { openDb } from '../src/db/index';
import { base32Decode, base32Encode, decryptSecret, encryptSecret } from '../src/services/crypto';
import { DEFAULT_SCRYPT_COST, PasswordHasher, commonPasswords, passwordPolicyError } from '../src/services/passwords';
import { consumeRecoveryCode, normalizeRecoveryCode, recoveryCodesLeft, regenerateRecoveryCodes } from '../src/services/recoveryCodes';
import { hotp, otpauthUri, totpAt, totpStep, verifyTotp } from '../src/services/totp';
import { createUser } from '../src/services/users';
import { TEST_ENCRYPTION_KEY } from './helpers';

const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

describe('TOTP (RFC 6238, SHA-1)', () => {
  it('vecteurs de test de l’annexe B (8 chiffres) et troncature à 6 chiffres', () => {
    const vectors: Array<[number, string]> = [
      [59, '94287082'],
      [1111111109, '07081804'],
      [1111111111, '14050471'],
      [1234567890, '89005924'],
      [2000000000, '69279037'],
      [20000000000, '65353130'],
    ];
    for (const [t, code] of vectors) {
      expect(totpAt(RFC_SECRET, t * 1000, 8), `T=${t}`).toBe(code);
      expect(totpAt(RFC_SECRET, t * 1000)).toBe(code.slice(2));
    }
  });

  it('HOTP (RFC 4226, annexe D)', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    expected.forEach((code, counter) => expect(hotp(RFC_SECRET, counter)).toBe(code));
  });

  it('fenêtre ±1 pas, refus au-delà, anti-rejeu par le dernier pas accepté', () => {
    const t = 1_800_000_000_000;
    const step = totpStep(t);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t), t, null)).toBe(step);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t - 30_000), t, null)).toBe(step - 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t + 30_000), t, null)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t - 60_000), t, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t + 60_000), t, null)).toBeNull();
    // Rejeu : un code dont le pas a déjà servi est refusé, même dans la fenêtre.
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t), t, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t - 30_000), t, step - 1)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpAt(RFC_SECRET, t + 30_000), t, step)).toBe(step + 1);
    expect(verifyTotp(RFC_SECRET, '12345', t, null)).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', t, null)).toBeNull();
  });

  it('URI otpauth', () => {
    expect(otpauthUri('alice', 'JBSWY3DPEHPK3PXP')).toBe(
      'otpauth://totp/FitWebApp:alice?secret=JBSWY3DPEHPK3PXP&issuer=FitWebApp&algorithm=SHA1&digits=6&period=30',
    );
  });
});

describe('base32 et chiffrement', () => {
  it('base32 RFC 4648 (aller-retour, vecteurs)', () => {
    expect(base32Encode(Buffer.from('foobar'))).toBe('MZXW6YTBOI');
    expect(base32Decode('mzxw6ytboi======').toString()).toBe('foobar');
    expect(base32Encode(RFC_SECRET)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(() => base32Decode('M1')).toThrow();
  });

  it('AES-256-GCM : contexte authentifié, mauvaise clé ou falsification refusées', () => {
    const enc = encryptSecret(TEST_ENCRYPTION_KEY, 'JBSWY3DPEHPK3PXP', 'totp:1');
    expect(enc).toMatch(/^v1\./);
    expect(enc).not.toContain('JBSWY3DPEHPK3PXP');
    expect(decryptSecret(TEST_ENCRYPTION_KEY, enc, 'totp:1')).toBe('JBSWY3DPEHPK3PXP');
    expect(() => decryptSecret(TEST_ENCRYPTION_KEY, enc, 'totp:2')).toThrow();
    expect(() => decryptSecret(Buffer.alloc(32, 9), enc, 'totp:1')).toThrow();
    const parts = enc.split('.');
    parts[3] = Buffer.from('autre').toString('base64url');
    expect(() => decryptSecret(TEST_ENCRYPTION_KEY, parts.join('.'), 'totp:1')).toThrow();
  });
});

describe('mots de passe (scrypt)', () => {
  it('paramètres de production : N=2^17, r=8, p=1, sel 16 octets, sortie 64 octets', async () => {
    expect(DEFAULT_SCRYPT_COST).toBe(2 ** 17);
    const hasher = new PasswordHasher();
    const hash = await hasher.hash('une phrase de passe');
    const [scheme, N, r, p, salt, key] = hash.split('$');
    expect([scheme, N, r, p]).toEqual(['scrypt', '131072', '8', '1']);
    expect(Buffer.from(salt!, 'base64')).toHaveLength(16);
    expect(Buffer.from(key!, 'base64')).toHaveLength(64);
    expect(await hasher.verify('une phrase de passe', hash)).toBe(true);
    expect(await hasher.verify('une phrase de passE', hash)).toBe(false);
    expect(hasher.needsRehash(hash)).toBe(false);
  }, 20_000);

  it('hachage factice pour un compte inconnu, rehachage si paramètres faibles, sels distincts', async () => {
    const weak = new PasswordHasher(2 ** 8);
    const strong = new PasswordHasher(2 ** 10);
    const h1 = await weak.hash('mot de passe');
    expect(await weak.hash('mot de passe')).not.toBe(h1);
    expect(await strong.verify('mot de passe', h1)).toBe(true); // paramètres lus dans le hachage
    expect(strong.needsRehash(h1)).toBe(true);
    expect(await strong.verify('mot de passe', null)).toBe(false);
    expect(await strong.verify('mot de passe', 'scrypt$999999999$8$1$xx$yy')).toBe(false);
  });

  it('au plus 2 calculs simultanés (sémaphore)', async () => {
    const hasher = new PasswordHasher(2 ** 12, 2);
    let active = 0;
    let max = 0;
    const sem = (hasher as unknown as { semaphore: { run: <T>(fn: () => Promise<T>) => Promise<T> } }).semaphore;
    await Promise.all(
      Array.from({ length: 6 }, () =>
        sem.run(async () => {
          active++;
          max = Math.max(max, active);
          await new Promise((r) => setTimeout(r, 5));
          active--;
        }),
      ),
    );
    expect(max).toBe(2);
    // Et les calculs réels passent par ce sémaphore.
    const hashes = await Promise.all(Array.from({ length: 4 }, (_, i) => hasher.hash(`mdp ${i}`)));
    expect(new Set(hashes).size).toBe(4);
  });

  it('politique : 12 à 128 caractères, pas de nom d’utilisateur, pas de mot de passe courant', () => {
    expect(commonPasswords().size).toBeGreaterThanOrEqual(9_990);
    expect(commonPasswords().has('password')).toBe(true);
    expect(passwordPolicyError('court', 'alice')).toMatch(/au moins 12 caractères/);
    expect(passwordPolicyError('x'.repeat(129), 'alice')).toMatch(/au plus 128/);
    expect(passwordPolicyError('mon-nom-est-ALICE-42', 'alice')).toMatch(/nom d’utilisateur/);
    expect(passwordPolicyError('Unbelievable', 'bob')).toMatch(/plus courants/);
    expect(passwordPolicyError('cheval agrafe correct', 'bob')).toBeNull();
    expect(passwordPolicyError('ééééééééééé', 'bob')).toMatch(/au moins 12/); // 11 caractères (pas 22 octets)
  });
});

describe('codes de secours', () => {
  it('10 codes XXXX-XXXX base32, hachés avec poivre, usage unique, régénération', () => {
    const db = openDb(':memory:');
    migrate(db);
    const id = createUser(db, { username: 'carla' }, '2026-12-01T00:00:00Z', { withDefaultReminders: false });
    const codes = regenerateRecoveryCodes(db, TEST_ENCRYPTION_KEY, id, '2026-12-01T00:00:00Z');
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);
    const stored = db.prepare('SELECT code_hash FROM recovery_codes').all() as Array<{ code_hash: string }>;
    for (const s of stored) for (const c of codes) expect(s.code_hash).not.toContain(c.replace('-', ''));
    expect(normalizeRecoveryCode(' abcd efgh ')).toBe('ABCDEFGH');
    expect(normalizeRecoveryCode('ABCD-EFG1')).toBeNull();
    expect(consumeRecoveryCode(db, TEST_ENCRYPTION_KEY, id, codes[0]!.toLowerCase(), 'x')).toBe(true);
    expect(consumeRecoveryCode(db, TEST_ENCRYPTION_KEY, id, codes[0]!, 'x')).toBe(false);
    expect(consumeRecoveryCode(db, Buffer.alloc(32, 1), id, codes[1]!, 'x')).toBe(false); // autre poivre
    expect(recoveryCodesLeft(db, id)).toBe(9);
    regenerateRecoveryCodes(db, TEST_ENCRYPTION_KEY, id, 'y');
    expect(consumeRecoveryCode(db, TEST_ENCRYPTION_KEY, id, codes[2]!, 'x')).toBe(false); // anciens codes invalidés
    expect(recoveryCodesLeft(db, id)).toBe(10);
  });
});
