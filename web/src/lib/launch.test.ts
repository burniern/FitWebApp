import { describe, expect, it } from 'vitest';
import type { InviteCodeInfo, PlatformSettings } from '@shared/types';
import { birthYearError, buildSignupRequest, emailError, normalizeInviteCode, validateSignup, type SignupForm } from './signup';
import { budgetUsage, healthBadge, healthEntries, inviteCodeStatus, signupsTotal, validateSettings } from './superadmin';
import { isSupporter, safeDonationLinks } from './support';

const NOW = new Date('2026-12-02T12:00:00Z');
const FORM: SignupForm = {
  email: ' lea@example.ch ',
  username: 'Lea',
  displayName: 'Léa',
  birthYear: '1990',
  method: 'password',
  password: 'une phrase de passe solide',
  inviteCode: '',
  acceptTerms: true,
  consentHealth: true,
};
const OPEN = { signup_mode: 'open' as const, min_age: 18 };

describe('inscription', () => {
  it('e-mail', () => {
    expect(emailError('lea@example.ch')).toBeNull();
    expect(emailError('')).toMatch(/Indiquez/);
    expect(emailError('lea@')).toBe('Adresse e-mail invalide.');
  });

  it('âge minimum 18 ans (année seule, message clair)', () => {
    expect(birthYearError('2008', 18, NOW)).toBeNull();
    expect(birthYearError('2009', 18, NOW)).toMatch(/18 ans et plus/);
    expect(birthYearError('', 18, NOW)).toMatch(/Indiquez/);
    expect(birthYearError('1850', 18, NOW)).toBe('Année de naissance invalide.');
    expect(birthYearError('2030', 18, NOW)).toBe('Année de naissance invalide.');
  });

  it('valide le formulaire : consentements, invitation, mot de passe', () => {
    expect(validateSignup(FORM, OPEN, NOW)).toEqual({});
    const e = validateSignup({ ...FORM, acceptTerms: false, consentHealth: false, password: 'court' }, OPEN, NOW);
    expect(Object.keys(e).sort()).toEqual(['health', 'password', 'terms']);
    expect(validateSignup(FORM, { signup_mode: 'invite_only', min_age: 18 }, NOW).inviteCode).toMatch(/code d’invitation/);
    expect(validateSignup({ ...FORM, method: 'passkey', password: '' }, OPEN, NOW)).toEqual({});
  });

  it('construit la requête (passkey : sans mot de passe)', () => {
    expect(buildSignupRequest(FORM, 'tok')).toEqual({
      email: 'lea@example.ch',
      username: 'lea',
      display_name: 'Léa',
      birth_year: 1990,
      accept_terms: true,
      consent_health_data: true,
      locale: 'fr-CH',
      timezone: expect.any(String),
      theme: 'auto',
      comfort: false,
      password: 'une phrase de passe solide',
      turnstile_token: 'tok',
    });
    const pk = buildSignupRequest({ ...FORM, method: 'passkey', inviteCode: ' ab cd-12 ' }, null);
    expect(pk.password).toBeUndefined();
    expect(pk.turnstile_token).toBeUndefined();
    expect(pk.invite_code).toBe('ABCD-12');
    expect(normalizeInviteCode('ab 12')).toBe('AB12');
  });
});

describe('soutien', () => {
  it('liens de dons https uniquement', () => {
    const links = safeDonationLinks([
      { kind: 'twint', label: 'TWINT', url: 'https://pay.example/twint' },
      { kind: 'paypal', label: 'PayPal', url: 'javascript:alert(1)' },
      { kind: 'stripe', label: 'Carte', url: 'http://buy.stripe.com/x' },
    ]);
    expect(links.map((l) => l.kind)).toEqual(['twint']);
  });

  it('statut « Soutien » actif si la date est future', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    expect(isSupporter({ supporter_until: '2027-03-01T00:00:00Z' }, now)).toBe(true);
    expect(isSupporter({ supporter_until: '2026-11-01T00:00:00Z' }, now)).toBe(false);
    expect(isSupporter({ supporter_until: null }, now)).toBe(false);
  });
});

describe('super admin', () => {
  const settings: PlatformSettings = {
    signup_mode: 'open',
    ai_enabled: true,
    ai_free_enabled: true,
    ai_monthly_budget_chf: 30,
    quotas: {
      free: { photo: { limit: 3, period: 'week' }, program: { limit: 1, period: 'month' } },
      supporter: { photo: { limit: 10, period: 'day' }, program: { limit: 4, period: 'month' } },
    },
    donation_links: [{ kind: 'twint', label: 'TWINT', url: 'https://pay.example' }],
    supporter_months: 3,
    hosting_cost_chf: 10,
  };

  it('valide les réglages', () => {
    expect(validateSettings(settings)).toBeNull();
    expect(validateSettings({ ...settings, ai_monthly_budget_chf: -1 })).toMatch(/Budget/);
    expect(
      validateSettings({ ...settings, quotas: { ...settings.quotas, free: { ...settings.quotas.free, photo: { limit: 1.5, period: 'week' } } } }),
    ).toMatch(/Gratuit › Analyse photo/);
    expect(validateSettings({ ...settings, donation_links: [{ kind: 'paypal', label: 'PayPal', url: 'http://x' }] })).toMatch(/https/);
  });

  it('jauge du budget IA', () => {
    expect(budgetUsage({ ai_cost_month_chf: 12, ai_budget_chf: 30 })).toEqual({ ratio: 0.4, level: 'ok' });
    expect(budgetUsage({ ai_cost_month_chf: 25, ai_budget_chf: 30 }).level).toBe('warn');
    expect(budgetUsage({ ai_cost_month_chf: 31, ai_budget_chf: 30 }).level).toBe('over');
    expect(budgetUsage({ ai_cost_month_chf: 5, ai_budget_chf: 0 }).ratio).toBe(0);
    expect(signupsTotal({ signups_by_day: [{ date: '2026-12-01', count: 2 }, { date: '2026-12-02', count: 3 }] })).toBe(5);
  });

  it('statut des codes d’invitation', () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    const base: InviteCodeInfo = { id: 1, uses_total: 5, uses_left: 2, created_at: '2026-12-01T00:00:00Z', expires_at: '2026-12-09T00:00:00Z', revoked: false };
    expect(inviteCodeStatus(base, now)).toBe('active');
    expect(inviteCodeStatus({ ...base, uses_left: 0 }, now)).toBe('used_up');
    expect(inviteCodeStatus({ ...base, expires_at: '2026-12-01T00:00:00Z' }, now)).toBe('expired');
    expect(inviteCodeStatus({ ...base, revoked: true }, now)).toBe('revoked');
  });

  it('bloc « Configuration » : ordre connu puis clés inconnues', () => {
    const e = healthEntries({ backups: { ok: false, message: 'à configurer' }, emails: { ok: true, message: 'Resend' }, autre: { ok: true, message: '' } });
    expect(e.map((x) => `${x.label}:${x.ok}`)).toEqual(['E-mails:true', 'Sauvegardes:false', 'autre:true']);
    // Clés du contrat (PlatformHealthKey) : toutes libellées, dans l'ordre.
    const all = healthEntries({
      cloudflare_access: { ok: true, message: '' },
      turnstile: { ok: false, message: '' },
      emails: { ok: false, message: '' },
      ai: { ok: true, message: '' },
      donations: { ok: false, message: '' },
      backups: { ok: true, message: '' },
    });
    expect(all.map((x) => x.label)).toEqual(['E-mails', 'Anti-robots (Turnstile)', 'Dons', 'IA', 'Sauvegardes', 'Cloudflare Access']);
    expect(healthBadge('cloudflare_access', true)).toBe('Retiré');
    expect(healthBadge('turnstile', false)).toBe('À configurer');
  });
});
