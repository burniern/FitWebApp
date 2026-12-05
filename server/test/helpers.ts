import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance, InjectOptions, LightMyRequestResponse } from 'fastify';
import { buildApp, type BuildAppOptions } from '../src/app';
import type { Config } from '../src/config';
import { openDb, type Db } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { createSession } from '../src/plugins/auth';
import type { MailMessage, Mailer } from '../src/services/mailer';
import { PasswordHasher } from '../src/services/passwords';
import { createUser } from '../src/services/users';

/** Clé de chiffrement de test (32 octets, fixe). */
export const TEST_ENCRYPTION_KEY = Buffer.alloc(32, 7);
/** Coût scrypt réduit pour les tests (le format et le code sont ceux de la production). */
export const TEST_SCRYPT_COST = 2 ** 10;
export const PUBLIC_URL = 'http://localhost:3000';
export const TEST_LEGAL_VERSION = '2026-12-02';

/** Mailer simulé : enregistre les messages (envoi synchrone à l'appel). */
export class FakeMailer implements Mailer {
  readonly configured = true;
  readonly sent: MailMessage[] = [];
  fail = false;
  async send(m: MailMessage): Promise<void> {
    this.sent.push(m);
    if (this.fail) throw new Error('échec simulé');
  }
  /** Jeton du dernier lien (fragment « #… ») envoyé à `to` pour la catégorie `kind`. */
  lastToken(kind: string, to?: string): string {
    const m = [...this.sent].reverse().find((x) => x.kind === kind && (to === undefined || x.to === to));
    const token = m ? /#([A-Za-z0-9_-]{43})/.exec(m.text)?.[1] : undefined;
    if (!token) throw new Error(`aucun lien ${kind}`);
    return token;
  }
}

export function makeConfig(overrides: Partial<Config> = {}): Config {
  const dataDir = mkdtempSync(join(tmpdir(), 'fw-test-'));
  mkdirSync(join(dataDir, 'exercises'), { recursive: true });
  return {
    production: false,
    publicUrl: PUBLIC_URL,
    allowedOrigins: [PUBLIC_URL],
    cfAccess: null,
    cfAccessExemptCidrs: [],
    trustedProxies: ['127.0.0.1/32', '::1/128'],
    encryptionKey: TEST_ENCRYPTION_KEY,
    anthropicApiKey: undefined,
    claudeModelPhoto: 'claude-haiku-5-5',
    claudeModelProgram: 'claude-sonnet-5-5',
    aiMonthlyBudgetChf: 30,
    usdToChf: 0.9,
    aiPrices: { 'claude-haiku-5-5': { input: 0.1, output: 0.5 }, 'claude-sonnet-5-5': { input: 2, output: 10 }, 'claude-opus-5-5': { input: 4, output: 20 } },
    resendApiKey: undefined,
    mailFrom: 'FitWebApp <no-reply@example.invalid>',
    turnstile: null,
    legalVersion: TEST_LEGAL_VERSION,
    signupModeDefault: 'open',
    signupDailyLimit: 50,
    donationLinks: [],
    stripeWebhookSecret: null,
    supporterMonthsDefault: 3,
    eurToChf: 0.95,
    batchAutoSearch: false,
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
    aiDailyLimit: 40,
    recipeSites: ['marmiton.org', 'swissmilk.ch', 'bettybossi.ch', 'ricardocuisine.com', '750g.com', 'cuisineaz.com', 'fooby.ch'],
    batchDailyLimit: 10,
    webDistDir: null,
    version: '9.9.9-test',
    backupRetentionDays: 14,
    monitoring: { pingUrl: null, backupPingUrl: null, allowedHosts: [], intervalMs: 5 * 60_000 },
    ...overrides,
  };
}

export interface TestContext {
  app: FastifyInstance;
  db: Db;
  config: Config;
  clock: { now: Date };
  mailer: FakeMailer;
}

export interface TestOptions {
  /**
   * Ajoute automatiquement l'en-tête anti-CSRF `X-FW-Requested-With: fitwebapp` aux requêtes non sûres injectées
   * (comme le fait le client web). `false` pour tester la protection CSRF elle-même.
   */
  csrfHeader?: boolean;
}

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Enveloppe `app.inject` pour ajouter l'en-tête anti-CSRF (s'il n'est pas déjà fourni). */
function withCsrfHeader(app: FastifyInstance): void {
  const original = app.inject.bind(app);
  const wrapped = (opts?: InjectOptions | string) => {
    if (opts && typeof opts === 'object' && !SAFE.has(String(opts.method ?? 'GET').toUpperCase())) {
      const headers = { ...(opts.headers ?? {}) } as Record<string, string | string[] | undefined>;
      const has = Object.keys(headers).some((k) => k.toLowerCase() === 'x-fw-requested-with');
      if (!has) headers['x-fw-requested-with'] = 'fitwebapp';
      return original({ ...opts, headers } as InjectOptions);
    }
    return original(opts as InjectOptions);
  };
  (app as unknown as { inject: typeof wrapped }).inject = wrapped;
}

/** App de test : base :memory: migrée, horloge contrôlable, services externes simulés. */
export async function makeApp(
  configOverrides: Partial<Config> = {},
  opts: Partial<Omit<BuildAppOptions, 'config' | 'db'>> = {},
  testOpts: TestOptions = {},
): Promise<TestContext> {
  const config = makeConfig(configOverrides);
  const db = openDb(':memory:');
  migrate(db);
  const clock = { now: new Date('2026-12-01T10:00:00Z') };
  const fetchMock = (async () => {
    throw new Error('fetch réel interdit dans les tests');
  }) as typeof fetch;
  const mailer = new FakeMailer();
  const app = await buildApp({
    config,
    db,
    now: () => clock.now,
    fetch: fetchMock,
    passwords: new PasswordHasher(TEST_SCRYPT_COST),
    mailer,
    ...opts,
  });
  if (testOpts.csrfHeader ?? true) withCsrfHeader(app);
  return { app, db, config, clock, mailer };
}

/** Jeton du cookie de session (développement HTTP : `fw_session` ; HTTPS : `__Host-fw_session`). */
export function sessionCookie(res: LightMyRequestResponse, name = 'fw_session'): string {
  const c = res.cookies.find((x) => x.name === name);
  if (!c) throw new Error(`cookie ${name} absent`);
  return c.value;
}

export interface TestUserOptions {
  username?: string;
  role?: 'superadmin' | 'admin' | 'user';
  /** Consentement aux CGU courantes (défaut : donné). */
  consent?: boolean;
  /** Session restreinte (2FA à configurer). */
  restricted?: boolean;
  /** Session en mode sensible (réauthentification récente). */
  reauth?: boolean;
}

let userSeq = 0;

/**
 * Crée directement en base un utilisateur actif (sans rappels par défaut, pour des tests déterministes) et une
 * session ; renvoie le jeton du cookie `fw_session`. Nom d'utilisateur unique généré si absent.
 */
export async function createUserWithSession(app: FastifyInstance, opts: TestUserOptions = {}): Promise<string> {
  const { db, now } = app.deps;
  const username = opts.username ?? `testeur${++userSeq}`;
  const userId = createUser(
    db,
    {
      username,
      role: opts.role ?? 'user',
      status: 'active',
      consent_version: opts.consent === false ? null : app.deps.config.legalVersion,
      health_consent: opts.consent !== false,
    },
    now().toISOString(),
    { withDefaultReminders: false },
  );
  return createSession(db, now(), {
    userId,
    authMethod: 'passkey',
    restricted: opts.restricted ?? false,
    reauth: opts.reauth ?? false,
  });
}

/** Identifiant de l'utilisateur à partir de son nom (tests). */
export function userIdByName(db: Db, username: string): number {
  const row = db.prepare('SELECT id FROM users WHERE username = ?').get(username) as { id: number } | undefined;
  if (!row) throw new Error(`utilisateur ${username} absent`);
  return row.id;
}

/** Nouvelle session (jeton de cookie) pour un utilisateur existant, p. ex. après un saut d'horloge > 30 jours. */
export function sessionFor(app: FastifyInstance, username: string): string {
  const { db, now } = app.deps;
  return createSession(db, now(), { userId: userIdByName(db, username), authMethod: 'passkey' });
}
