import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config';

describe('loadConfig', () => {
  it('APP_PASSWORD obligatoire, message en français', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    expect(() => loadConfig({ APP_PASSWORD: '' })).toThrow(/APP_PASSWORD est obligatoire/);
  });

  it('valeurs par défaut', () => {
    const c = loadConfig({ APP_PASSWORD: 'x', WEB_DIST_DIR: '/inexistant' });
    expect(c).toMatchObject({
      appPassword: 'x',
      port: 3000,
      dataDir: '/data',
      tz: 'Europe/Zurich',
      claudeModel: 'claude-opus-5-5',
      cookieSecure: 'auto',
      vapidSubject: 'mailto:admin@example.invalid',
      offUserAgent: 'FitWebApp/1.0 (self-hosted)',
      offBaseUrl: 'https://world.openfoodfacts.org',
      offSearchUrl: 'https://search.openfoodfacts.org/search',
      anthropicApiKey: undefined,
      webDistDir: null,
    });
    expect(c.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('valide PORT et COOKIE_SECURE', () => {
    expect(loadConfig({ APP_PASSWORD: 'x', PORT: '8080', COOKIE_SECURE: 'true' })).toMatchObject({
      port: 8080,
      cookieSecure: 'true',
    });
    expect(() => loadConfig({ APP_PASSWORD: 'x', PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ APP_PASSWORD: 'x', COOKIE_SECURE: 'oui' })).toThrow(/COOKIE_SECURE/);
  });

  it('chaîne vide = non défini (ANTHROPIC_API_KEY)', () => {
    expect(loadConfig({ APP_PASSWORD: 'x', ANTHROPIC_API_KEY: '  ' }).anthropicApiKey).toBeUndefined();
  });
});

describe('validation du fuseau horaire', () => {
  it('refuse un TZ invalide', async () => {
    const { loadConfig } = await import('../src/config');
    expect(() => loadConfig({ APP_PASSWORD: 'x', TZ: 'Mars/Olympus' } as NodeJS.ProcessEnv)).toThrow(/TZ/);
    expect(loadConfig({ APP_PASSWORD: 'x', TZ: 'Europe/Paris' } as NodeJS.ProcessEnv).tz).toBe('Europe/Paris');
  });
});
