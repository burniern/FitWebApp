import { z } from 'zod';
import { isIP } from 'node:net';
import { DEFAULT_RECIPE_SITES } from '../../shared/types';
import { readVersion, resolveWebDist } from './paths';
import { isAllowedPingUrl, isValidPingHost } from './services/healthPing';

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

/** Entier borné facultatif (variable d'environnement), avec message d'erreur français. */
const intVar = (name: string, def: number, min: number, max: number) =>
  optionalString.transform((v, ctx) => {
    if (v === undefined) return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
      ctx.addIssue({ code: 'custom', message: `${name} doit être un nombre entier entre ${min} et ${max}.` });
      return z.NEVER;
    }
    return n;
  });

/** Nombre décimal borné facultatif. */
const numVar = (name: string, def: number, min: number, max: number) =>
  optionalString.transform((v, ctx) => {
    if (v === undefined) return def;
    const n = Number(v.replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) {
      ctx.addIssue({ code: 'custom', message: `${name} doit être un nombre entre ${min} et ${max}.` });
      return z.NEVER;
    }
    return n;
  });

const boolVar = (name: string, def: boolean) =>
  optionalString.transform((v, ctx) => {
    if (v === undefined) return def;
    const s = v.toLowerCase();
    if (['1', 'true', 'oui', 'yes'].includes(s)) return true;
    if (['0', 'false', 'non', 'no'].includes(s)) return false;
    ctx.addIssue({ code: 'custom', message: `${name} doit valoir true ou false.` });
    return z.NEVER;
  });

/** URL https valide (liens de dons). */
export function isHttpsUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && v.length <= 500;
  } catch {
    return false;
  }
}

/**
 * Prix de l'API Claude en USD par million de jetons (entrée / sortie), pour le budget mensuel global.
 * Source : catalogue des modèles Anthropic (2026-12-02). Claude Haiku 5.5 : tarif des invites ≤ 100 000 jetons
 * (celles de l'app sont bien plus courtes). Modèle inconnu : tarif le plus élevé de la table (prudence).
 * Surchargeable par AI_PRICES (JSON : {"modele": {"input": 1, "output": 5}}).
 */
export const DEFAULT_AI_PRICES: Readonly<Record<string, { input: number; output: number }>> = {
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-sonnet-5': { input: 2, output: 10 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-opus-5': { input: 5, output: 25 },
};

const pricesSchema = z.record(
  z.string().min(1).max(100),
  z.object({ input: z.number().min(0).max(1000), output: z.number().min(0).max(1000) }).strict(),
);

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
    CLAUDE_MODEL_PHOTO: optionalString.transform((v) => v ?? 'claude-haiku-5-5'),
    CLAUDE_MODEL_PROGRAM: optionalString.transform((v) => v ?? 'claude-sonnet-5-5'),
    AI_MONTHLY_BUDGET_CHF: numVar('AI_MONTHLY_BUDGET_CHF', 30, 0, 100000),
    USD_CHF_RATE: numVar('USD_CHF_RATE', 0.9, 0.01, 100),
    AI_PRICES: optionalString,
    RESEND_API_KEY: optionalString,
    MAIL_FROM: optionalString,
    TURNSTILE_SITE_KEY: optionalString,
    TURNSTILE_SECRET_KEY: optionalString,
    LEGAL_VERSION: optionalString.transform((v) => v ?? '2026-12-02'),
    SIGNUP_MODE: optionalString,
    SIGNUP_DAILY_LIMIT: intVar('SIGNUP_DAILY_LIMIT', 50, 0, 100000),
    DONATION_TWINT_URL: optionalString,
    DONATION_PAYPAL_URL: optionalString,
    DONATION_STRIPE_URL: optionalString,
    STRIPE_PAYMENT_LINK_URL: optionalString,
    STRIPE_WEBHOOK_SECRET: optionalString,
    SUPPORTER_MONTHS: intVar('SUPPORTER_MONTHS', 3, 1, 24),
    EUR_CHF_RATE: numVar('EUR_CHF_RATE', 0.95, 0.01, 100),
    BATCH_AUTO_SEARCH: boolVar('BATCH_AUTO_SEARCH', false),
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
    BACKUP_RETENTION_DAYS: intVar('BACKUP_RETENTION_DAYS', 14, 1, 365),
    HEALTHCHECK_PING_URL: optionalString,
    HEALTHCHECK_BACKUP_PING_URL: optionalString,
    HEALTHCHECK_ALLOWED_HOSTS: optionalString,
    HEALTHCHECK_PING_INTERVAL_MIN: intVar('HEALTHCHECK_PING_INTERVAL_MIN', 5, 1, 1440),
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
    if (e.LEGAL_VERSION !== undefined && !/^[\w.-]{1,32}$/.test(e.LEGAL_VERSION)) {
      ctx.addIssue({ code: 'custom', message: 'LEGAL_VERSION invalide : 1 à 32 caractères parmi lettres, chiffres, « . », « - » et « _ » (ex. 2026-12-02).' });
    }
    if (e.SIGNUP_MODE !== undefined && e.SIGNUP_MODE !== 'open' && e.SIGNUP_MODE !== 'invite_only') {
      ctx.addIssue({ code: 'custom', message: 'SIGNUP_MODE doit valoir « open » ou « invite_only ».' });
    }
    if ((e.TURNSTILE_SITE_KEY === undefined) !== (e.TURNSTILE_SECRET_KEY === undefined)) {
      ctx.addIssue({ code: 'custom', message: 'TURNSTILE_SITE_KEY et TURNSTILE_SECRET_KEY doivent être définis ensemble (ou aucun des deux).' });
    }
    if (e.RESEND_API_KEY !== undefined && e.MAIL_FROM === undefined) {
      ctx.addIssue({ code: 'custom', message: 'MAIL_FROM est obligatoire avec RESEND_API_KEY (ex. « FitWebApp <no-reply@mondomaine.ch> »).' });
    }
    if (e.MAIL_FROM !== undefined && !/^(?:[^<>@\r\n]{1,80} <[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/.test(e.MAIL_FROM)) {
      ctx.addIssue({ code: 'custom', message: 'MAIL_FROM invalide (ex. « FitWebApp <no-reply@mondomaine.ch> »).' });
    }
    for (const [name, value] of [
      ['DONATION_TWINT_URL', e.DONATION_TWINT_URL],
      ['DONATION_PAYPAL_URL', e.DONATION_PAYPAL_URL],
      ['DONATION_STRIPE_URL', e.DONATION_STRIPE_URL],
      ['STRIPE_PAYMENT_LINK_URL', e.STRIPE_PAYMENT_LINK_URL],
    ] as const) {
      if (value !== undefined && !isHttpsUrl(value)) ctx.addIssue({ code: 'custom', message: `${name} doit être une adresse https.` });
    }
    if (e.STRIPE_WEBHOOK_SECRET !== undefined && !/^[\x21-\x7e]{16,256}$/.test(e.STRIPE_WEBHOOK_SECRET)) {
      ctx.addIssue({ code: 'custom', message: 'STRIPE_WEBHOOK_SECRET invalide : secret de signature du webhook Stripe attendu (whsec_…).' });
    }
    if (e.AI_PRICES !== undefined) {
      let ok = false;
      try {
        ok = pricesSchema.safeParse(JSON.parse(e.AI_PRICES)).success;
      } catch {
        ok = false;
      }
      if (!ok) ctx.addIssue({ code: 'custom', message: 'AI_PRICES invalide : JSON {"modele": {"input": 2, "output": 10}} (USD par million de jetons).' });
    }
    for (const site of list(e.RECIPE_SITES)) {
      if (!isRecipeSiteDomain(normalizeRecipeSite(site))) {
        ctx.addIssue({ code: 'custom', message: `RECIPE_SITES : domaine invalide « ${site} » (ex. marmiton.org).` });
      }
    }
    for (const h of list(e.HEALTHCHECK_ALLOWED_HOSTS)) {
      if (!isValidPingHost(h)) {
        ctx.addIssue({ code: 'custom', message: `HEALTHCHECK_ALLOWED_HOSTS : hôte invalide « ${h} » (nom ou adresse, sans « http:// » ni port, ex. 192.168.1.10).` });
      }
    }
    for (const [name, value] of [
      ['HEALTHCHECK_PING_URL', e.HEALTHCHECK_PING_URL],
      ['HEALTHCHECK_BACKUP_PING_URL', e.HEALTHCHECK_BACKUP_PING_URL],
    ] as const) {
      if (value !== undefined && !isAllowedPingUrl(value, list(e.HEALTHCHECK_ALLOWED_HOSTS))) {
        ctx.addIssue({
          code: 'custom',
          message: `${name} refusée : adresse https://hc-ping.com/… attendue, ou hôte ajouté dans HEALTHCHECK_ALLOWED_HOSTS (instance auto-hébergée, http accepté pour cet hôte seulement).`,
        });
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
  /** Modèle par fonction IA : analyse de photo (Haiku 5.5, économique) et génération de programme (Sonnet 5.5). */
  claudeModelPhoto: string;
  claudeModelProgram: string;
  /** Budget mensuel global de l'IA (CHF), valeur initiale du réglage plateforme. */
  aiMonthlyBudgetChf: number;
  /** Conversion USD → CHF du coût de l'API. */
  usdToChf: number;
  /** Prix USD par million de jetons, par modèle. */
  aiPrices: Record<string, { input: number; output: number }>;
  /** Clé de l'API Resend (e-mails) ; sans clé : liens journalisés en développement, erreur claire en production. */
  resendApiKey: string | undefined;
  /** Expéditeur des e-mails (« Nom <adresse> »). */
  mailFrom: string;
  /** Cloudflare Turnstile (anti-robots) ; null : désactivé. */
  turnstile: { siteKey: string; secretKey: string } | null;
  /** Version courante des CGU / confidentialité à accepter. */
  legalVersion: string;
  /** Mode d'inscription initial (tant que le super admin ne l'a pas réglé). */
  signupModeDefault: 'open' | 'invite_only';
  /** Plafond global d'inscriptions par 24 h. */
  signupDailyLimit: number;
  /** Liens de dons initiaux (réglage plateforme). */
  donationLinks: Array<{ kind: 'twint' | 'paypal' | 'stripe'; url: string; label: string }>;
  /** Secret de signature du webhook Stripe (STRIPE_WEBHOOK_SECRET) ; null : reconnaissance automatique désactivée. */
  stripeWebhookSecret: string | null;
  /** Durée initiale du statut « Soutien » après un don, en mois (réglage plateforme ensuite). */
  supporterMonthsDefault: number;
  /** Conversion EUR → CHF (transparence des coûts : montant couvert ce mois). */
  eurToChf: number;
  /** Batch cooking : recherche automatique sur les sites (désactivée par défaut : import par lien seul). */
  batchAutoSearch: boolean;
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
  /** Nombre de copies quotidiennes locales conservées dans DATA_DIR/backups. */
  backupRetentionDays: number;
  /** Supervision sortante facultative (docs/SUPERVISION.md). */
  monitoring: MonitoringConfig;
}

export interface MonitoringConfig {
  /** Ping périodique (« l'application est prête ») ; null : désactivé. */
  pingUrl: string | null;
  /** Ping après chaque sauvegarde quotidienne ; null : `pingUrl` est utilisé à la place. */
  backupPingUrl: string | null;
  /** Hôtes supplémentaires autorisés pour les pings (instance auto-hébergée). */
  allowedHosts: string[];
  /** Intervalle des vérifications et du ping périodique. */
  intervalMs: number;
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
    claudeModelPhoto: e.CLAUDE_MODEL_PHOTO,
    claudeModelProgram: e.CLAUDE_MODEL_PROGRAM,
    aiMonthlyBudgetChf: e.AI_MONTHLY_BUDGET_CHF,
    usdToChf: e.USD_CHF_RATE,
    aiPrices: { ...DEFAULT_AI_PRICES, ...(e.AI_PRICES ? pricesSchema.parse(JSON.parse(e.AI_PRICES)) : {}) },
    resendApiKey: e.RESEND_API_KEY,
    mailFrom: e.MAIL_FROM ?? 'FitWebApp <no-reply@example.invalid>',
    turnstile:
      e.TURNSTILE_SITE_KEY && e.TURNSTILE_SECRET_KEY ? { siteKey: e.TURNSTILE_SITE_KEY, secretKey: e.TURNSTILE_SECRET_KEY } : null,
    legalVersion: e.LEGAL_VERSION,
    signupModeDefault: e.SIGNUP_MODE === 'open' ? 'open' : 'invite_only',
    signupDailyLimit: e.SIGNUP_DAILY_LIMIT,
    donationLinks: [
      ...(e.DONATION_TWINT_URL ? [{ kind: 'twint' as const, url: e.DONATION_TWINT_URL, label: 'TWINT' }] : []),
      ...(e.DONATION_PAYPAL_URL ? [{ kind: 'paypal' as const, url: e.DONATION_PAYPAL_URL, label: 'PayPal' }] : []),
      // STRIPE_PAYMENT_LINK_URL (phase 15) prime sur l'ancien nom DONATION_STRIPE_URL.
      ...((e.STRIPE_PAYMENT_LINK_URL ?? e.DONATION_STRIPE_URL)
        ? [{ kind: 'stripe' as const, url: (e.STRIPE_PAYMENT_LINK_URL ?? e.DONATION_STRIPE_URL)!, label: 'Carte bancaire (Stripe)' }]
        : []),
    ],
    stripeWebhookSecret: e.STRIPE_WEBHOOK_SECRET ?? null,
    supporterMonthsDefault: e.SUPPORTER_MONTHS,
    eurToChf: e.EUR_CHF_RATE,
    batchAutoSearch: e.BATCH_AUTO_SEARCH,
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
    backupRetentionDays: e.BACKUP_RETENTION_DAYS,
    monitoring: {
      pingUrl: e.HEALTHCHECK_PING_URL ?? null,
      backupPingUrl: e.HEALTHCHECK_BACKUP_PING_URL ?? null,
      allowedHosts: list(e.HEALTHCHECK_ALLOWED_HOSTS).map((h) => h.toLowerCase().replace(/\.$/, '')),
      intervalMs: e.HEALTHCHECK_PING_INTERVAL_MIN * 60_000,
    },
  };
}
