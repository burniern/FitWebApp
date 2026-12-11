import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebAuthnError } from '@simplewebauthn/browser';
import {
  assessPassword,
  displayNameError,
  forgetToken,
  groupSecret,
  isCompleteRecoveryCode,
  normalizeOtp,
  normalizeRecoveryCode,
  recoveryCodesText,
  takeTokenFromHash,
  usernameError,
} from './accountRules';
import { AUDIT_EVENTS, AUDIT_LABELS, auditDetails, auditLabel } from './audit';
import { describeUserAgent } from './userAgent';
import { isCatalogPath, isUserDataCache } from './swRoutes';
import { formatAgo } from './datetime';
import { defaultPasskeyName, isPasskeyCancel, passkeyErrorMessage, toRegistrationResult } from './passkey';
import { ApiErrorClass } from '../api/client';
import { adminAuditPath, invitationStatus } from '../api/admin';
import { aiQuotaErrorMessage } from './ai';
import { aiStatusFixture } from '../test/accountFixtures';

describe('règles de compte', () => {
  it('nom d’utilisateur : 3–32 caractères [a-z0-9._-]', () => {
    expect(usernameError('lea')).toBeNull();
    expect(usernameError('Léa')).toMatch(/Caractères autorisés/);
    expect(usernameError('ab')).toMatch(/3 caractères/);
    expect(usernameError('a'.repeat(33))).toMatch(/32/);
    expect(usernameError('  Jean.Dupont_2 ')).toBeNull(); // normalisé en minuscules
    expect(usernameError('<script>')).not.toBeNull();
  });

  it('nom affiché : lettres, chiffres, espaces et - _ . \' ; balises refusées', () => {
    expect(displayNameError('Léa Müller-O’Neil')).toBeNull();
    expect(displayNameError("Jean d'Arc")).toBeNull();
    expect(displayNameError('<script>alert(1)</script>')).not.toBeNull();
    expect(displayNameError('')).not.toBeNull();
    expect(displayNameError('x'.repeat(41))).toMatch(/40/);
  });

  it('robustesse du mot de passe : longueur seule (≥ 12), pas le nom d’utilisateur', () => {
    expect(assessPassword('').valid).toBe(false);
    expect(assessPassword('court').label).toMatch(/encore 7 caractères/);
    expect(assessPassword('abcdefghijkl')).toMatchObject({ valid: true, strength: 'ok' });
    expect(assessPassword('aaaaaaaaaaaaaaaa').strength).toBe('good');
    expect(assessPassword('une phrase de passe longue').strength).toBe('strong');
    expect(assessPassword('xxlea-secret-123', 'lea')).toMatchObject({ valid: false, strength: 'contains_username' });
  });

  it('codes : TOTP (collage « 123 456 »), secours XXXX-XXXX, secret groupé par 4', () => {
    expect(normalizeOtp('123 456')).toBe('123456');
    expect(normalizeOtp('12a3456789')).toBe('123456');
    expect(normalizeRecoveryCode('abcd2345')).toBe('ABCD-2345');
    expect(normalizeRecoveryCode('ab')).toBe('AB');
    expect(isCompleteRecoveryCode('ABCD-2345')).toBe(true);
    expect(isCompleteRecoveryCode('ABCD-234')).toBe(false);
    expect(groupSecret('jbswy3dpehpk3pxp')).toBe('JBSW Y3DP EHPK 3PXP');
  });

  it('fichier texte des codes de secours', () => {
    const txt = recoveryCodesText(['AAAA-BBBB', 'CCCC-DDDD'], 'lea', new Date('2026-12-01T10:00:00Z'));
    expect(txt).toContain('Compte : lea');
    expect(txt).toContain(' 1. AAAA-BBBB');
    expect(txt).toContain(' 2. CCCC-DDDD');
  });

  it('jeton lu dans le fragment puis retiré de l’URL (idempotent)', () => {
    window.history.replaceState(null, '', '/invitation#jeton%2Babc');
    expect(takeTokenFromHash('/invitation', 'k')).toBe('jeton+abc');
    expect(window.location.hash).toBe('');
    expect(window.location.href).not.toContain('jeton');
    expect(takeTokenFromHash('/invitation', 'k')).toBe('jeton+abc');
    forgetToken('k');
    expect(takeTokenFromHash('/invitation', 'k')).toBeNull();
  });
});

describe('journal de sécurité', () => {
  it('chaque événement a un libellé français', () => {
    expect(AUDIT_EVENTS).toHaveLength(41);
    for (const e of AUDIT_EVENTS) expect(AUDIT_LABELS[e]).toMatch(/\S/);
    expect(auditLabel('login_failure')).toBe('Échec de connexion');
    expect(auditLabel('inconnu')).toBe('inconnu');
  });

  it('détails lisibles, en français (clés et valeurs envoyées par le serveur)', () => {
    expect(auditDetails({ details: { method: 'passkey', remove_2fa: true, limit: 1000 } })).toBe(
      `Méthode : Passkey · 2FA retirée : oui · Limite : ${new Intl.NumberFormat('fr-CH').format(1000)}`,
    );
    expect(auditDetails({ details: { invitation: 3, role: 'user', hours: 24, via: 'cli' } })).toBe(
      'Invitation n° : 3 · Rôle : Utilisateur · Durée (h) : 24 · Origine : ligne de commande',
    );
    expect(auditDetails({ details: { step: 'accepted', remove_2fa: false, changed: 'password' } })).toBe(
      'Étape : lien utilisé · 2FA retirée : non · Modifié : mot de passe',
    );
    expect(auditDetails({ details: { method: 'reauth' } })).toBe('Méthode : Confirmation d’identité');
    expect(auditDetails({ details: { reason: 'email_mismatch' } })).toBe('Motif : e-mail Access différent');
    expect(auditDetails({ details: { by: 'self', sessions_revoked: 2, claims: true } })).toBe(
      'Par : l’utilisateur · Sessions fermées : 2 · Reprise du compte initial : oui',
    );
    // Phase 10 : détails des nouveaux événements, aucun identifiant technique affiché tel quel.
    expect(auditDetails({ details: { mode: 'invite_only', invite: true, passkey_only: false } })).toBe(
      'Mode d’inscription : sur invitation · Code d’invitation : oui · Passkey seule : non',
    );
    expect(auditDetails({ details: { reason: 'email_taken' } })).toBe('Motif : adresse déjà utilisée');
    expect(auditDetails({ details: { invite: 1234, uses: 5, days: 30 } })).toBe(
      'Code d’invitation : 1234 · Utilisations : 5 · Durée (jours) : 30',
    );
    expect(auditDetails({ details: { changed: 'signup_mode,quotas', signup_mode: 'open', ai_enabled: true, budget_chf: 30 } })).toBe(
      'Modifié : mode d’inscription, quotas IA · Mode d’inscription : libre · IA activée : oui · Budget IA (CHF) : 30',
    );
    expect(auditDetails({ details: { feature: 'photo', limit: 3 } })).toBe('Fonction : analyse photo · Limite : 3');
    expect(auditDetails({ details: { via: 'email', step: 'created' } })).toBe('Origine : e-mail · Étape : lien créé');
    expect(auditDetails({ details: { months: 3, until: '2027-03-02T12:00:00.000Z' } })).toBe('Mois : 3 · Jusqu’au : 2 mars 2027');
  });

  it('pagination et filtres du journal admin', () => {
    expect(adminAuditPath({ event: '', user_id: null }, null)).toBe('/api/admin/audit?limit=50');
    expect(adminAuditPath({ event: 'login_failure', user_id: 3 }, 120)).toBe(
      '/api/admin/audit?event=login_failure&user_id=3&before=120&limit=50',
    );
  });
});

describe('divers', () => {
  it('user-agent lisible', () => {
    expect(
      describeUserAgent(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
      ),
    ).toBe('Safari sur iPhone');
    expect(
      describeUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148'),
    ).toBe('Application installée sur iPhone');
    expect(
      describeUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'),
    ).toBe('Chrome sur Mac');
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox sur Windows');
    expect(describeUserAgent(null)).toBe('Appareil inconnu');
  });

  it('cache du service worker : catalogue seulement', () => {
    expect(isCatalogPath('/api/exercises')).toBe(true);
    expect(isCatalogPath('/api/exercises/meta')).toBe(true);
    expect(isCatalogPath('/api/exercises/barbell-squat')).toBe(true);
    expect(isCatalogPath('/api/exercises/barbell-squat/last')).toBe(false);
    expect(isCatalogPath('/api/exercises/barbell-squat/progress')).toBe(false);
    expect(isCatalogPath('/api/workouts')).toBe(false);
    expect(isUserDataCache('api-catalog')).toBe(true);
    expect(isUserDataCache('media')).toBe(false);
  });

  it('dates relatives', () => {
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(formatAgo('2026-12-01T11:59:30Z', now)).toBe('à l’instant');
    expect(formatAgo('2026-12-01T11:55:00Z', now)).toBe('il y a 5 min');
    expect(formatAgo('2026-11-30T12:00:00Z', now)).toBe('il y a 1 j');
  });

  it('invitations : statut', () => {
    const base = { id: 1, role: 'user' as const, suggested_name: null, created_at: '2026-12-01T00:00:00Z', used_at: null, revoked: false };
    const now = Date.parse('2026-12-01T12:00:00Z');
    expect(invitationStatus({ ...base, expires_at: '2026-12-02T00:00:00Z' }, now)).toBe('pending');
    expect(invitationStatus({ ...base, expires_at: '2026-12-01T01:00:00Z' }, now)).toBe('expired');
    expect(invitationStatus({ ...base, expires_at: '2026-12-02T00:00:00Z', used_at: '2026-12-01T02:00:00Z' }, now)).toBe('used');
    expect(invitationStatus({ ...base, expires_at: '2026-12-02T00:00:00Z', revoked: true }, now)).toBe('revoked');
  });

  it('quota IA : message positif sur un refus 429 AI_QUOTA, rien pour les autres erreurs', () => {
    const err = new ApiErrorClass('AI_QUOTA', 'Quota.', 429);
    expect(aiQuotaErrorMessage(err, 'photo', aiStatusFixture({ period: 'week' }))).toMatch(/^Plus d’analyses cette semaine/);
    expect(aiQuotaErrorMessage(new ApiErrorClass('AI_ERROR', 'x', 502), 'photo', aiStatusFixture())).toBeNull();
  });
});

describe('passkeys', () => {
  afterEach(() => vi.restoreAllMocks());

  it('messages d’erreur français', () => {
    const cause = new Error('x');
    expect(passkeyErrorMessage(new WebAuthnError({ message: 'x', code: 'ERROR_CEREMONY_ABORTED', cause }))).toMatch(/annulée/);
    expect(
      passkeyErrorMessage(new WebAuthnError({ message: 'x', code: 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED', cause })),
    ).toMatch(/déjà enregistrée/);
    expect(
      passkeyErrorMessage(new WebAuthnError({ message: 'x', code: 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT', cause })),
    ).toMatch(/pas compatible/);
    expect(passkeyErrorMessage(new DOMException('x', 'NotAllowedError'))).toMatch(/annulée ou délai/);
    expect(passkeyErrorMessage(new ApiErrorClass('UNAUTHORIZED', 'Passkey inconnue.', 401))).toBe('Passkey inconnue.');
    expect(isPasskeyCancel(new DOMException('x', 'NotAllowedError'))).toBe(true);
    expect(isPasskeyCancel(new Error('autre'))).toBe(false);
  });

  it('réponse d’enregistrement (avec ou sans codes) et nom par défaut', () => {
    const passkey = { id: 'a', name: 'iPhone', created_at: '2026-12-01T10:00:00.000Z', last_used_at: null, backed_up: true };
    expect(toRegistrationResult({ passkey, recovery_codes: ['AAAA-BBBB'] })).toEqual({ passkey, recovery_codes: ['AAAA-BBBB'] });
    expect(toRegistrationResult({ passkey })).toEqual({ passkey, recovery_codes: null });
    expect(defaultPasskeyName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)')).toBe('iPhone');
  });
});
