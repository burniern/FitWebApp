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
      claudeModel: 'claude-opus-5-5',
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
