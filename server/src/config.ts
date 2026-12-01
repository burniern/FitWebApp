import { z } from 'zod';
import { readVersion, resolveWebDist } from './paths';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const envSchema = z.object({
  APP_PASSWORD: z
    .string({ error: 'La variable d’environnement APP_PASSWORD est obligatoire (mot de passe de connexion).' })
    .min(1, 'La variable d’environnement APP_PASSWORD est obligatoire (mot de passe de connexion).'),
  SESSION_SECRET: optionalString,
  ANTHROPIC_API_KEY: optionalString,
  CLAUDE_MODEL: optionalString.transform((v) => v ?? 'claude-opus-5-5'),
  PORT: optionalString.transform((v, ctx) => {
    if (v === undefined) return 3000;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 65535) {
      ctx.addIssue({ code: 'custom', message: 'PORT doit être un nombre entier entre 1 et 65535.' });
      return z.NEVER;
    }
    return n;
  }),
  DATA_DIR: optionalString.transform((v) => v ?? '/data'),
  TZ: optionalString
    .transform((v) => v ?? 'Europe/Zurich')
    .refine(
      (tz) => {
        try {
          new Intl.DateTimeFormat('fr-CH', { timeZone: tz });
          return true;
        } catch {
          return false;
        }
      },
      { message: 'Fuseau horaire TZ invalide (exemple : Europe/Zurich).' },
    ),
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString.transform((v) => v ?? 'mailto:admin@example.invalid'),
  EXERCISE_IMAGES_URL: optionalString.transform(
    (v) => v ?? 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/',
  ),
  OFF_USER_AGENT: optionalString.transform((v) => v ?? 'FitWebApp/1.0 (self-hosted)'),
  OFF_BASE_URL: optionalString.transform((v) => (v ?? 'https://world.openfoodfacts.org').replace(/\/+$/, '')),
  OFF_SEARCH_URL: optionalString.transform((v) => v ?? 'https://search.openfoodfacts.org/search'),
  COOKIE_SECURE: optionalString.transform((v, ctx) => {
    const value = (v ?? 'auto').toLowerCase();
    if (value !== 'auto' && value !== 'true' && value !== 'false') {
      ctx.addIssue({ code: 'custom', message: 'COOKIE_SECURE doit valoir « auto », « true » ou « false ».' });
      return z.NEVER;
    }
    return value;
  }),
  AI_DAILY_LIMIT: optionalString.transform((v, ctx) => {
    if (v === undefined) return 40;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 10000) {
      ctx.addIssue({ code: 'custom', message: 'AI_DAILY_LIMIT doit être un nombre entier entre 0 et 10000.' });
      return z.NEVER;
    }
    return n;
  }),
  WEB_DIST_DIR: optionalString,
  APP_VERSION: optionalString,
});

export interface Config {
  appPassword: string;
  sessionSecret: string | undefined;
  anthropicApiKey: string | undefined;
  claudeModel: string;
  port: number;
  dataDir: string;
  tz: string;
  vapidPublicKey: string | undefined;
  vapidPrivateKey: string | undefined;
  vapidSubject: string;
  exerciseImagesUrl: string;
  offUserAgent: string;
  /** Racine de l'API produit Open Food Facts (sans « / » final). */
  offBaseUrl: string;
  /** Point d'accès de recherche search-a-licious. */
  offSearchUrl: string;
  cookieSecure: 'auto' | 'true' | 'false';
  /** Nombre d'appels IA par jour et par utilisateur (surchargeable par `users.ai_daily_limit`). */
  aiDailyLimit: number;
  /** Dossier du frontend compilé, null si absent (API seule). */
  webDistDir: string | null;
  version: string;
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Lit et valide la configuration. Lève ConfigError avec un message français lisible. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `- ${i.message}`);
    throw new ConfigError(`Configuration invalide :\n${[...new Set(lines)].join('\n')}`);
  }
  const e = parsed.data;
  return {
    appPassword: e.APP_PASSWORD,
    sessionSecret: e.SESSION_SECRET,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    claudeModel: e.CLAUDE_MODEL,
    port: e.PORT,
    dataDir: e.DATA_DIR,
    tz: e.TZ,
    vapidPublicKey: e.VAPID_PUBLIC_KEY,
    vapidPrivateKey: e.VAPID_PRIVATE_KEY,
    vapidSubject: e.VAPID_SUBJECT,
    exerciseImagesUrl: e.EXERCISE_IMAGES_URL,
    offUserAgent: e.OFF_USER_AGENT,
    offBaseUrl: e.OFF_BASE_URL,
    offSearchUrl: e.OFF_SEARCH_URL,
    cookieSecure: e.COOKIE_SECURE,
    aiDailyLimit: e.AI_DAILY_LIMIT,
    webDistDir: resolveWebDist(e.WEB_DIST_DIR),
    version: readVersion(e.APP_VERSION),
  };
}
