import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULT_TRUSTED_PROXIES, loadConfig } from '../src/config';

const KEY = Buffer.alloc(32, 1).toString('base64');
const base = { APP_ENCRYPTION_KEY: KEY, WEB_DIST_DIR: '/inexistant' };

describe('loadConfig', () => {
  it('APP_ENCRYPTION_KEY obligatoire (32 octets base64), message en français', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({})).toThrow(/APP_ENCRYPTION_KEY est obligatoire/);
    expect(() => loadConfig({ APP_ENCRYPTION_KEY: '' })).toThrow(/openssl rand -base64 32/);
    expect(() => loadConfig({ APP_ENCRYPTION_KEY: Buffer.alloc(16).toString('base64') })).toThrow(/APP_ENCRYPTION_KEY invalide/);
    expect(() => loadConfig({ APP_ENCRYPTION_KEY: 'pas du base64 !' })).toThrow(/APP_ENCRYPTION_KEY invalide/);
    expect(loadConfig(base).encryptionKey).toEqual(Buffer.alloc(32, 1));
  });

  it('APP_PASSWORD, SESSION_SECRET et COOKIE_SECURE ne sont plus utilisés', () => {
    const c = loadConfig({ ...base, APP_PASSWORD: 'x', SESSION_SECRET: 'y', COOKIE_SECURE: 'true' }) as unknown as Record<string, unknown>;
    expect(c.appPassword).toBeUndefined();
    expect(c.sessionSecret).toBeUndefined();
    expect(c.cookieSecure).toBeUndefined();
  });

  it('valeurs par défaut (développement)', () => {
    const c = loadConfig(base);
    expect(c).toMatchObject({
      production: false,
      publicUrl: 'http://localhost:3000',
      allowedOrigins: ['http://localhost:3000', 'http://localhost:5173'],
      cfAccess: null,
      cfAccessExemptCidrs: [],
      trustedProxies: DEFAULT_TRUSTED_PROXIES,
      port: 3000,
      dataDir: '/data',
      tz: 'Europe/Zurich',
      claudeModelPhoto: 'claude-haiku-5-5',
      claudeModelProgram: 'claude-sonnet-5-5',
      aiMonthlyBudgetChf: 30,
      usdToChf: 0.9,
      resendApiKey: undefined,
      turnstile: null,
      legalVersion: '2026-12-02',
      signupModeDefault: 'invite_only',
      donationLinks: [],
      batchAutoSearch: false,
      vapidSubject: 'mailto:admin@example.invalid',
      offUserAgent: 'FitWebApp/1.0 (self-hosted)',
      offBaseUrl: 'https://world.openfoodfacts.org',
      offSearchUrl: 'https://search.openfoodfacts.org/search',
      anthropicApiKey: undefined,
      aiDailyLimit: 40,
      webDistDir: null,
    });
    // Aucun réseau privé (LAN, Docker) n'est cru par défaut : boucle locale uniquement.
    expect(DEFAULT_TRUSTED_PROXIES).toEqual(['127.0.0.1/32', '::1/128']);
    expect(loadConfig({ ...base, TRUSTED_PROXIES: '' }).trustedProxies).toEqual(['127.0.0.1/32', '::1/128']);
    expect(c.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('phase 10 : services facultatifs absents acceptés en production ; validation des variables fournies', () => {
    const prod = { ...base, NODE_ENV: 'production', PUBLIC_URL: 'https://fit.example.ch' };
    const c = loadConfig(prod);
    expect(c).toMatchObject({ resendApiKey: undefined, turnstile: null, donationLinks: [], cfAccess: null });
    const full = loadConfig({
      ...prod,
      RESEND_API_KEY: 're_test',
      MAIL_FROM: 'FitWebApp <no-reply@example.ch>',
      TURNSTILE_SITE_KEY: '0x4AAA',
      TURNSTILE_SECRET_KEY: '0x4BBB',
      DONATION_TWINT_URL: 'https://twint.example.ch/don',
      AI_MONTHLY_BUDGET_CHF: '12,5',
      AI_PRICES: '{"claude-haiku-5-5": {"input": 0.2, "output": 1}}',
      BATCH_AUTO_SEARCH: 'true',
      SIGNUP_MODE: 'open',
      CLAUDE_MODEL_PHOTO: 'claude-opus-5-5',
    });
    expect(full.turnstile).toEqual({ siteKey: '0x4AAA', secretKey: '0x4BBB' });
    expect(full.donationLinks).toEqual([{ kind: 'twint', url: 'https://twint.example.ch/don', label: 'TWINT' }]);
    expect(full.aiMonthlyBudgetChf).toBe(12.5);
    expect(full.aiPrices['claude-haiku-5-5']).toEqual({ input: 0.2, output: 1 });
    expect(full.aiPrices['claude-sonnet-5-5']).toEqual({ input: 2, output: 10 });
    expect(full.batchAutoSearch).toBe(true);
    expect(full.signupModeDefault).toBe('open');
    expect(full.claudeModelPhoto).toBe('claude-opus-5-5');
    expect(() => loadConfig({ ...prod, TURNSTILE_SITE_KEY: 'x' })).toThrow(/TURNSTILE_SITE_KEY et TURNSTILE_SECRET_KEY/);
    expect(() => loadConfig({ ...prod, RESEND_API_KEY: 're_x' })).toThrow(/MAIL_FROM est obligatoire/);
    expect(() => loadConfig({ ...prod, DONATION_PAYPAL_URL: 'http://paypal.me/x' })).toThrow(/DONATION_PAYPAL_URL/);
    expect(() => loadConfig({ ...prod, AI_PRICES: '{"x": 1}' })).toThrow(/AI_PRICES/);
    expect(() => loadConfig({ ...prod, BATCH_AUTO_SEARCH: 'peut-être' })).toThrow(/BATCH_AUTO_SEARCH/);
    expect(() => loadConfig({ ...prod, SIGNUP_MODE: 'libre' })).toThrow(/SIGNUP_MODE/);
  });

  it('PUBLIC_URL obligatoire en production, origine http(s) sans chemin', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production' })).toThrow(/PUBLIC_URL est obligatoire en production/);
    const c = loadConfig({ ...base, NODE_ENV: 'production', PUBLIC_URL: 'https://fit.example.ch/', EXTRA_ORIGINS: 'https://nas.tail1.ts.net, http://127.0.0.1:3000' });
    expect(c.publicUrl).toBe('https://fit.example.ch');
    expect(c.allowedOrigins).toEqual(['https://fit.example.ch', 'https://nas.tail1.ts.net', 'http://127.0.0.1:3000']);
    expect(() => loadConfig({ ...base, PUBLIC_URL: 'https://fit.example.ch/app' })).toThrow(/PUBLIC_URL doit être/);
    expect(() => loadConfig({ ...base, PUBLIC_URL: 'ftp://fit.example.ch' })).toThrow(/PUBLIC_URL doit être/);
    expect(() => loadConfig({ ...base, EXTRA_ORIGINS: 'pas-une-url' })).toThrow(/EXTRA_ORIGINS/);
  });

  it('Cloudflare Access : les deux variables ou aucune', () => {
    expect(() => loadConfig({ ...base, CF_ACCESS_TEAM_DOMAIN: 'equipe.cloudflareaccess.com' })).toThrow(/doivent être définis ensemble/);
    expect(() => loadConfig({ ...base, CF_ACCESS_AUD: 'abc' })).toThrow(/doivent être définis ensemble/);
    expect(() => loadConfig({ ...base, CF_ACCESS_TEAM_DOMAIN: 'pas un domaine', CF_ACCESS_AUD: 'abc' })).toThrow(/CF_ACCESS_TEAM_DOMAIN invalide/);
    const c = loadConfig({ ...base, CF_ACCESS_TEAM_DOMAIN: 'https://Equipe.cloudflareaccess.com/', CF_ACCESS_AUD: 'aud123' });
    expect(c.cfAccess).toEqual({ teamDomain: 'equipe.cloudflareaccess.com', aud: 'aud123' });
  });

  it('listes d’adresses : CF_ACCESS_EXEMPT_CIDRS et TRUSTED_PROXIES validés', () => {
    const c = loadConfig({ ...base, CF_ACCESS_EXEMPT_CIDRS: '100.64.0.0/10, fd7a:115c:a1e0::/48', TRUSTED_PROXIES: '172.30.97.2/32' });
    expect(c.cfAccessExemptCidrs).toEqual(['100.64.0.0/10', 'fd7a:115c:a1e0::/48']);
    expect(c.trustedProxies).toEqual(['172.30.97.2/32']);
    expect(() => loadConfig({ ...base, TRUSTED_PROXIES: '10.0.0.0/33' })).toThrow(/TRUSTED_PROXIES/);
    expect(() => loadConfig({ ...base, CF_ACCESS_EXEMPT_CIDRS: 'abc' })).toThrow(/CF_ACCESS_EXEMPT_CIDRS/);
  });

  it('valide PORT et AI_DAILY_LIMIT', () => {
    expect(loadConfig({ ...base, PORT: '8080', AI_DAILY_LIMIT: '5' })).toMatchObject({ port: 8080, aiDailyLimit: 5 });
    expect(() => loadConfig({ ...base, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ ...base, AI_DAILY_LIMIT: '-1' })).toThrow(/AI_DAILY_LIMIT/);
  });

  it('chaîne vide = non défini (ANTHROPIC_API_KEY)', () => {
    expect(loadConfig({ ...base, ANTHROPIC_API_KEY: '  ' }).anthropicApiKey).toBeUndefined();
  });

  it('refuse un TZ invalide', () => {
    expect(() => loadConfig({ ...base, TZ: 'Mars/Olympus' })).toThrow(/TZ/);
    expect(loadConfig({ ...base, TZ: 'Europe/Paris' }).tz).toBe('Europe/Paris');
  });
});
