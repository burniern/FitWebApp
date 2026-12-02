import { z } from 'zod';
import { isIP } from 'node:net';
import { DEFAULT_RECIPE_SITES } from '../../shared/types';
import { readVersion, resolveWebDist } from './paths';

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

/**
 * Proxys de confiance par défaut : boucle locale uniquement. Le réseau local et les réseaux Docker ne sont jamais
 * crus d'office (un appareil du LAN pourrait sinon falsifier `CF-Connecting-IP`) ; `docker-compose.yml` fixe
 * l'adresse de `cloudflared` (172.30.97.2) et la passe explicitement dans `TRUSTED_PROXIES`.
 */
export const DEFAULT_TRUSTED_PROXIES = ['127.0.0.1/32', '::1/128'];
const DEV_PUBLIC_URL = 'http://localhost:3000';
/** En développement (PUBLIC_URL non défini) : serveur Vite. */
const DEV_EXTRA_ORIGINS = ['http://localhost:5173'];

/** Origine `scheme://hôte[:port]` d'une URL http(s) sans chemin, ou null si invalide. */
export function parseOrigin(value: string): string | null {
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** Adresse IP ou plage CIDR valide (IPv4 ou IPv6). */
export function isCidr(value: string): boolean {
  const [addr, prefix, extra] = value.split('/');
  if (extra !== undefined || !addr) return false;
  const family = isIP(addr);
  if (!family) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

const envSchema = z
  .object({
    NODE_ENV: optionalString,
    PUBLIC_URL: optionalString,
    EXTRA_ORIGINS: optionalString,
    CF_ACCESS_TEAM_DOMAIN: optionalString,
    CF_ACCESS_AUD: optionalString,
    CF_ACCESS_EXEMPT_CIDRS: optionalString,
    TRUSTED_PROXIES: optionalString,
    APP_ENCRYPTION_KEY: optionalString,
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
    AI_DAILY_LIMIT: optionalString.transform((v, ctx) => {
      if (v === undefined) return 40;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 10000) {
        ctx.addIssue({ code: 'custom', message: 'AI_DAILY_LIMIT doit être un nombre entier entre 0 et 10000.' });
        return z.NEVER;
      }
      return n;
    }),
    RECIPE_SITES: optionalString,
    BATCH_DAILY_LIMIT: optionalString.transform((v, ctx) => {
      if (v === undefined) return 10;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 1000) {
        ctx.addIssue({ code: 'custom', message: 'BATCH_DAILY_LIMIT doit être un nombre entier entre 0 et 1000.' });
        return z.NEVER;
      }
      return n;
    }),
    WEB_DIST_DIR: optionalString,
    APP_VERSION: optionalString,
  })
  .superRefine((e, ctx) => {
    const production = e.NODE_ENV === 'production';
    if (e.PUBLIC_URL === undefined) {
      if (production) {
        ctx.addIssue({
          code: 'custom',
          message: 'La variable PUBLIC_URL est obligatoire en production (adresse publique, ex. https://fit.mondomaine.ch).',
        });
      }
    } else if (!parseOrigin(e.PUBLIC_URL.replace(/\/+$/, ''))) {
      ctx.addIssue({
        code: 'custom',
        message: 'PUBLIC_URL doit être une adresse http(s) sans chemin (ex. https://fit.mondomaine.ch).',
      });
    }
    for (const o of list(e.EXTRA_ORIGINS)) {
      if (!parseOrigin(o.replace(/\/+$/, ''))) {
        ctx.addIssue({ code: 'custom', message: `EXTRA_ORIGINS : origine invalide « ${o} » (ex. https://nas.tailxxxx.ts.net).` });
      }
    }
    if ((e.CF_ACCESS_TEAM_DOMAIN === undefined) !== (e.CF_ACCESS_AUD === undefined)) {
      ctx.addIssue({
        code: 'custom',
        message: 'CF_ACCESS_TEAM_DOMAIN et CF_ACCESS_AUD doivent être définis ensemble (ou aucun des deux).',
      });
    }
    if (e.CF_ACCESS_TEAM_DOMAIN !== undefined) {
      const team = e.CF_ACCESS_TEAM_DOMAIN.replace(/^https:\/\//, '').replace(/\/+$/, '');
      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(team)) {
        ctx.addIssue({
          code: 'custom',
          message: 'CF_ACCESS_TEAM_DOMAIN invalide (ex. monequipe.cloudflareaccess.com).',
        });
      }
    }
    for (const [name, value] of [
      ['CF_ACCESS_EXEMPT_CIDRS', e.CF_ACCESS_EXEMPT_CIDRS],
      ['TRUSTED_PROXIES', e.TRUSTED_PROXIES],
    ] as const) {
      for (const c of list(value)) {
        if (!isCidr(c)) ctx.addIssue({ code: 'custom', message: `${name} : adresse ou plage invalide « ${c} » (ex. 100.64.0.0/10).` });
      }
    }
    for (const site of list(e.RECIPE_SITES)) {
      if (!isRecipeSiteDomain(normalizeRecipeSite(site))) {
        ctx.addIssue({ code: 'custom', message: `RECIPE_SITES : domaine invalide « ${site} » (ex. marmiton.org).` });
      }
    }
    const keyMessage =
      'La variable APP_ENCRYPTION_KEY est obligatoire : 32 octets encodés en base64 (générez-la avec « openssl rand -base64 32 »).';
    if (e.APP_ENCRYPTION_KEY === undefined) {
      ctx.addIssue({ code: 'custom', message: keyMessage });
    } else if (
      !/^[A-Za-z0-9+/]+={0,2}$/.test(e.APP_ENCRYPTION_KEY) ||
      Buffer.from(e.APP_ENCRYPTION_KEY, 'base64').length !== 32
    ) {
      ctx.addIssue({ code: 'custom', message: `APP_ENCRYPTION_KEY invalide. ${keyMessage}` });
    }
  });

/**
 * Sites de recettes autorisés par défaut : source unique `DEFAULT_RECIPE_SITES` (shared/types.ts). Vérification du
 * 2026-12-02 : « cuisine-libre.fr » répond mais n'est pas un site de recettes structurées (import → 422).
 */
export { DEFAULT_RECIPE_SITES };

/** « https://www.Marmiton.org/ » → « marmiton.org » (domaine enregistrable, sans www.). */
export function normalizeRecipeSite(site: string): string {
  return site
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
}

/** Nom de domaine DNS (pas d'adresse IP, pas de port). */
export function isRecipeSiteDomain(d: string): boolean {
  return /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d);
}

export interface CloudflareAccessConfig {
  /** Domaine d'équipe, ex. `monequipe.cloudflareaccess.com` (émetteur `https://<domaine>`). */
  teamDomain: string;
  /** Tag AUD de l'application Access. */
  aud: string;
}

export interface Config {
  /** NODE_ENV=production. */
  production: boolean;
  /** Origine publique de l'application (sans « / » final) : RP ID des passkeys, liens d'invitation. */
  publicUrl: string;
  /** Origines acceptées (CSRF, WebAuthn) : PUBLIC_URL + EXTRA_ORIGINS. */
  allowedOrigins: string[];
  /** Vérification du JWT Cloudflare Access (null : désactivée). */
  cfAccess: CloudflareAccessConfig | null;
  /** Sources (IP de la connexion) dispensées du JWT Access. */
  cfAccessExemptCidrs: string[];
  /** Proxys dont l'en-tête CF-Connecting-IP est cru. */
  trustedProxies: string[];
  /** Clé AES-256 (32 octets) : secrets TOTP, poivre des codes de secours. */
  encryptionKey: Buffer;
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
  /** Nombre d'appels IA par jour et par utilisateur (surchargeable par `users.ai_daily_limit`). */
  aiDailyLimit: number;
  /** Domaines des sites de recettes autorisés (batch cooking), sans « www. ». */
  recipeSites: string[];
  /** Générations de plans de batch cooking par jour et par utilisateur. */
  batchDailyLimit: number;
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
  const publicUrl = parseOrigin((e.PUBLIC_URL ?? DEV_PUBLIC_URL).replace(/\/+$/, ''))!;
  const extra = list(e.EXTRA_ORIGINS).map((o) => parseOrigin(o.replace(/\/+$/, ''))!);
  if (e.PUBLIC_URL === undefined) extra.push(...DEV_EXTRA_ORIGINS);
  return {
    production: e.NODE_ENV === 'production',
    publicUrl,
    allowedOrigins: [...new Set([publicUrl, ...extra])],
    cfAccess:
      e.CF_ACCESS_TEAM_DOMAIN && e.CF_ACCESS_AUD
        ? {
            teamDomain: e.CF_ACCESS_TEAM_DOMAIN.replace(/^https:\/\//, '').replace(/\/+$/, '').toLowerCase(),
            aud: e.CF_ACCESS_AUD,
          }
        : null,
    cfAccessExemptCidrs: list(e.CF_ACCESS_EXEMPT_CIDRS),
    trustedProxies: e.TRUSTED_PROXIES === undefined ? [...DEFAULT_TRUSTED_PROXIES] : list(e.TRUSTED_PROXIES),
    encryptionKey: Buffer.from(e.APP_ENCRYPTION_KEY!, 'base64'),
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
    aiDailyLimit: e.AI_DAILY_LIMIT,
    recipeSites:
      e.RECIPE_SITES === undefined
        ? [...DEFAULT_RECIPE_SITES]
        : [...new Set(list(e.RECIPE_SITES).map(normalizeRecipeSite))],
    batchDailyLimit: e.BATCH_DAILY_LIMIT,
    webDistDir: resolveWebDist(e.WEB_DIST_DIR),
    version: readVersion(e.APP_VERSION),
  };
}
