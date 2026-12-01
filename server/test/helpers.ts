import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app';
import type { Config } from '../src/config';
import { openDb, type Db } from '../src/db/index';
import { migrate } from '../src/db/migrate';

export const PASSWORD = 'mot-de-passe-test';

export function makeConfig(overrides: Partial<Config> = {}): Config {
  const dataDir = mkdtempSync(join(tmpdir(), 'fw-test-'));
  mkdirSync(join(dataDir, 'exercises'), { recursive: true });
  return {
    appPassword: PASSWORD,
    sessionSecret: 'secret-test',
    anthropicApiKey: undefined,
    claudeModel: 'claude-opus-5-5',
    port: 0,
    dataDir,
    tz: 'Europe/Zurich',
    vapidPublicKey: undefined,
    vapidPrivateKey: undefined,
    vapidSubject: 'mailto:test@example.invalid',
    exerciseImagesUrl: 'http://example.invalid/',
    offUserAgent: 'FitWebApp/test',
    offBaseUrl: 'https://world.openfoodfacts.org',
    offSearchUrl: 'https://search.openfoodfacts.org/search',
    cookieSecure: 'auto',
    webDistDir: null,
    version: '9.9.9-test',
    ...overrides,
  };
}

export interface TestContext {
  app: FastifyInstance;
  db: Db;
  config: Config;
  clock: { now: Date };
}

/** App de test : base :memory: migrée, horloge contrôlable, services externes simulés. */
export async function makeApp(
  configOverrides: Partial<Config> = {},
  opts: Partial<Omit<BuildAppOptions, 'config' | 'db'>> = {},
): Promise<TestContext> {
  const config = makeConfig(configOverrides);
  const db = openDb(':memory:');
  migrate(db);
  const clock = { now: new Date('2026-12-01T10:00:00Z') };
  const fetchMock = (async () => {
    throw new Error('fetch réel interdit dans les tests');
  }) as typeof fetch;
  const app = await buildApp({ config, db, now: () => clock.now, fetch: fetchMock, ...opts });
  return { app, db, config, clock };
}

export function sessionCookie(res: LightMyRequestResponse): string {
  const c = res.cookies.find((x) => x.name === 'fw_session');
  if (!c) throw new Error('cookie fw_session absent');
  return c.value;
}

export async function login(app: FastifyInstance): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: PASSWORD } });
  if (res.statusCode !== 200) throw new Error(`connexion échouée : ${res.statusCode} ${res.body}`);
  return sessionCookie(res);
}
