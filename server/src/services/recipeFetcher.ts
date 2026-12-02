/**
 * Récupération sûre des pages de recettes (docs/BATCH_COOKING.md §5) :
 * - https uniquement, port par défaut, sans identifiants dans l'URL ;
 * - hôte ∈ RECIPE_SITES (ou « www. » + domaine) — les images acceptent en plus l'hôte d'image enregistré à l'import ;
 * - résolution DNS (injectable) : toute adresse non publique (privée, boucle, lien local, ULA…) est refusée ;
 * - redirections suivies manuellement (3 au plus), chacune re-vérifiée (hôte, DNS, robots.txt) ;
 * - corps lu en flux, borné (3 Mo pour les pages), délai global de 10 s ;
 * - `User-Agent` identifiable, robots.txt respecté (cache 24 h), au plus 1 requête par seconde et par site.
 *
 * Limite connue : la connexion est ouverte par `fetch` qui résout de nouveau le nom ; une attaque par
 * « DNS rebinding » exigerait de contrôler le DNS d'un des sites autorisés (liste fermée de sites publics).
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { get, run, type Db } from '../db/index';
import type { FetchFn } from '../types';
import { isAllowedSiteHost, isPublicIp } from './netGuard';
import { isPathAllowed, parseRobots, type RobotsPolicy } from './robotsTxt';

export type LookupFn = (hostname: string) => Promise<Array<{ address: string; family: number }>>;

/** Résolution DNS système (toutes les adresses, ordre du résolveur). */
export const systemLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

export const USER_AGENT = 'FitWebApp/1.0 (usage personnel)';
/** Jeton d'agent recherché dans robots.txt. */
export const ROBOTS_AGENT = 'fitwebapp';
export const PAGE_MAX_BYTES = 3 * 1024 * 1024;
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 3;
export const MIN_INTERVAL_MS = 1000;
export const ROBOTS_CACHE_MS = 24 * 60 * 60 * 1000;

export type FetchRefusal =
  | 'protocol'
  | 'credentials'
  | 'port'
  | 'host'
  | 'dns'
  | 'private_ip'
  | 'robots'
  | 'redirect'
  | 'too_many_redirects'
  | 'too_large'
  | 'timeout'
  | 'http'
  | 'content_type'
  | 'network';

const MESSAGES: Record<FetchRefusal, string> = {
  protocol: 'Adresse refusée : seul le protocole https est autorisé.',
  credentials: 'Adresse refusée : identifiants interdits dans l’adresse.',
  port: 'Adresse refusée : port non standard.',
  host: 'Ce site ne fait pas partie des sites de recettes autorisés.',
  dns: 'Le site est introuvable (DNS).',
  private_ip: 'Adresse refusée : le site pointe vers une adresse réseau non publique.',
  robots: 'Le site n’autorise pas la lecture de cette page (robots.txt).',
  redirect: 'Redirection invalide.',
  too_many_redirects: 'Trop de redirections.',
  too_large: 'Page trop volumineuse.',
  timeout: 'Le site met trop de temps à répondre.',
  http: 'Le site a répondu par une erreur.',
  content_type: 'Type de contenu inattendu.',
  network: 'Le site est injoignable.',
};

/** Récupération refusée ou impossible (raison technique + message français). */
export class FetchRefusedError extends Error {
  override name = 'FetchRefusedError';
  constructor(
    readonly reason: FetchRefusal,
    detail?: string,
    readonly status?: number,
  ) {
    super(detail ? `${MESSAGES[reason]} (${detail})` : MESSAGES[reason]);
  }
}

export interface RecipeFetcherOptions {
  db: Db;
  fetch: FetchFn;
  lookup?: LookupFn;
  /** Domaines autorisés (sans « www. »). */
  sites: readonly string[];
  /** Horloge (caches). */
  now: () => Date;
  /** Attente (limitation de débit) et horloge monotone associée, simulables. */
  sleep?: (ms: number) => Promise<void>;
  monotonic?: () => number;
  userAgent?: string;
  timeoutMs?: number;
  minIntervalMs?: number;
}

export interface FetchedResource {
  finalUrl: string;
  status: number;
  contentType: string;
  body: Buffer;
}

interface GetOptions {
  maxBytes: number;
  accept: string;
  /** Hôtes supplémentaires autorisés (hôte d'image issu du JSON-LD d'un site autorisé). */
  extraHosts?: ReadonlySet<string>;
  /** Vérifier robots.txt (toujours, sauf pour robots.txt lui-même). */
  robots: boolean;
}

/** Clé de limitation de débit : le site (sans « www. »). */
const throttleKey = (host: string) => host.toLowerCase().replace(/^www\./, '');

export class RecipeFetcher {
  private readonly lookup: LookupFn;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly monotonic: () => number;
  private readonly userAgent: string;
  private readonly timeoutMs: number;
  private readonly minIntervalMs: number;
  /** Prochain créneau autorisé par site (horloge monotone, ms). */
  private readonly nextSlot = new Map<string, number>();
  private readonly crawlDelay = new Map<string, number>();
  private readonly robotsMemo = new Map<string, Promise<RobotsPolicy>>();

  constructor(private readonly opts: RecipeFetcherOptions) {
    this.lookup = opts.lookup ?? systemLookup;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.monotonic = opts.monotonic ?? (() => performance.now());
    this.userAgent = opts.userAgent ?? USER_AGENT;
    this.timeoutMs = opts.timeoutMs ?? FETCH_TIMEOUT_MS;
    this.minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
  }

  get sites(): readonly string[] {
    return this.opts.sites;
  }

  /** Vérifie l'URL (protocole, hôte, port) puis la résolution DNS. Lève FetchRefusedError. */
  async checkUrl(url: URL, extraHosts?: ReadonlySet<string>): Promise<void> {
    if (url.protocol !== 'https:') throw new FetchRefusedError('protocol');
    if (url.username || url.password) throw new FetchRefusedError('credentials');
    if (url.port !== '' && url.port !== '443') throw new FetchRefusedError('port');
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (isIP(host.replace(/^\[|\]$/g, ''))) throw new FetchRefusedError('host');
    if (!isAllowedSiteHost(host, this.opts.sites) && !extraHosts?.has(host)) throw new FetchRefusedError('host', host);
    let addresses: Array<{ address: string }>;
    try {
      addresses = await this.lookup(host);
    } catch {
      throw new FetchRefusedError('dns', host);
    }
    if (addresses.length === 0) throw new FetchRefusedError('dns', host);
    for (const a of addresses) {
      if (!isPublicIp(a.address)) throw new FetchRefusedError('private_ip', host);
    }
  }

  /** Attend le créneau du site (1 requête/s, ou Crawl-delay s'il est plus long). */
  private async throttle(host: string): Promise<void> {
    const key = throttleKey(host);
    const interval = Math.max(this.minIntervalMs, this.crawlDelay.get(key) ?? 0);
    const now = this.monotonic();
    const slot = Math.max(now, this.nextSlot.get(key) ?? 0);
    this.nextSlot.set(key, slot + interval);
    if (slot > now) await this.sleep(slot - now);
  }

  /** robots.txt de l'hôte (cache 24 h en base ; 4xx = tout autorisé ; 5xx/erreur = tout refusé, non mis en cache). */
  async robotsPolicy(host: string, extraHosts?: ReadonlySet<string>): Promise<RobotsPolicy> {
    const h = host.toLowerCase();
    const memo = this.robotsMemo.get(h);
    if (memo) return memo;
    const p = this.loadRobots(h, extraHosts).finally(() => this.robotsMemo.delete(h));
    this.robotsMemo.set(h, p);
    return p;
  }

  private async loadRobots(host: string, extraHosts?: ReadonlySet<string>): Promise<RobotsPolicy> {
    const { db, now } = this.opts;
    const cached = get<{ status: number; body: string; fetched_at: string }>(
      db,
      'SELECT status, body, fetched_at FROM robots_cache WHERE host = ?',
      host,
    );
    const fresh = cached && now().getTime() - Date.parse(cached.fetched_at) < ROBOTS_CACHE_MS;
    let status: number;
    let body: string;
    if (cached && fresh) {
      status = cached.status;
      body = cached.body;
    } else {
      try {
        const res = await this.get(new URL(`https://${host}/robots.txt`), {
          maxBytes: 512 * 1024,
          accept: 'text/plain,*/*;q=0.5',
          extraHosts,
          robots: false,
        });
        status = res.status;
        body = status >= 200 && status < 300 ? decodeBody(res.body, res.contentType) : '';
      } catch (err) {
        if (err instanceof FetchRefusedError && err.reason === 'http' && err.status !== undefined && err.status < 500) {
          status = err.status;
          body = '';
        } else {
          // Serveur indisponible : prudence, tout est refusé (sans mise en cache).
          return { rules: [{ allow: false, pattern: '/' }], crawlDelayS: null };
        }
      }
      run(
        db,
        `INSERT INTO robots_cache (host, status, body, fetched_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(host) DO UPDATE SET status = excluded.status, body = excluded.body, fetched_at = excluded.fetched_at`,
        host,
        status,
        body,
        now().toISOString(),
      );
    }
    const policy: RobotsPolicy =
      status >= 200 && status < 300 ? parseRobots(body, ROBOTS_AGENT) : { rules: [], crawlDelayS: null };
    if (policy.crawlDelayS) this.crawlDelay.set(throttleKey(host), policy.crawlDelayS * 1000);
    return policy;
  }

  /** L'URL est-elle autorisée par robots.txt ? */
  async robotsAllows(url: URL, extraHosts?: ReadonlySet<string>): Promise<boolean> {
    const policy = await this.robotsPolicy(url.hostname, extraHosts);
    return isPathAllowed(policy, `${url.pathname}${url.search}`);
  }

  /** GET sûr avec redirections manuelles re-vérifiées. Lève FetchRefusedError (statut HTTP non 2xx compris). */
  private async get(start: URL, o: GetOptions): Promise<FetchedResource> {
    let url = start;
    for (let hop = 0; ; hop++) {
      await this.checkUrl(url, o.extraHosts);
      if (o.robots && !(await this.robotsAllows(url, o.extraHosts))) throw new FetchRefusedError('robots');
      await this.throttle(url.hostname);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      try {
        let res: Response;
        try {
          res = await this.opts.fetch(url.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': this.userAgent,
              Accept: o.accept,
              'Accept-Language': 'fr-CH,fr;q=0.9',
            },
          });
        } catch (err) {
          if (controller.signal.aborted) throw new FetchRefusedError('timeout');
          throw new FetchRefusedError('network', err instanceof Error ? err.message.slice(0, 100) : undefined);
        }
        if (res.status >= 300 && res.status < 400) {
          await res.body?.cancel().catch(() => undefined);
          const location = res.headers.get('location');
          if (!location) throw new FetchRefusedError('redirect');
          if (hop >= MAX_REDIRECTS) throw new FetchRefusedError('too_many_redirects');
          let next: URL;
          try {
            next = new URL(location, url);
          } catch {
            throw new FetchRefusedError('redirect');
          }
          url = next;
          continue;
        }
        if (res.status < 200 || res.status >= 300) {
          await res.body?.cancel().catch(() => undefined);
          throw new FetchRefusedError('http', `HTTP ${res.status}`, res.status);
        }
        const body = await readCapped(res, o.maxBytes, controller);
        return { finalUrl: url.toString(), status: res.status, contentType: res.headers.get('content-type') ?? '', body };
      } catch (err) {
        if (err instanceof FetchRefusedError) throw err;
        if (controller.signal.aborted) throw new FetchRefusedError('timeout');
        throw new FetchRefusedError('network');
      } finally {
        clearTimeout(timer);
      }
    }
  }

  /** Page HTML d'un site autorisé (3 Mo max). */
  async fetchPage(rawUrl: string): Promise<{ finalUrl: string; html: string }> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new FetchRefusedError('protocol');
    }
    const res = await this.get(url, {
      maxBytes: PAGE_MAX_BYTES,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      robots: true,
    });
    const ct = res.contentType.toLowerCase();
    if (ct && !ct.includes('text/html') && !ct.includes('application/xhtml+xml')) {
      throw new FetchRefusedError('content_type', ct.slice(0, 60));
    }
    return { finalUrl: res.finalUrl, html: decodeBody(res.body, res.contentType) };
  }

  /** Image (2 Mo max) : hôtes autorisés + hôte d'image enregistré pour la recette. */
  async fetchImage(rawUrl: string, imageHost: string | null): Promise<FetchedResource> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new FetchRefusedError('protocol');
    }
    const extra = new Set<string>(imageHost ? [imageHost.toLowerCase()] : []);
    return this.get(url, {
      maxBytes: IMAGE_MAX_BYTES,
      accept: 'image/avif,image/webp,image/jpeg,image/png;q=0.9',
      extraHosts: extra,
      robots: true,
    });
  }
}

/** Lit le corps en flux et s'arrête dès que la limite est dépassée. */
async function readCapped(res: Response, maxBytes: number, controller: AbortController): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new FetchRefusedError('too_large');
  }
  if (!res.body) return Buffer.alloc(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      controller.abort();
      throw new FetchRefusedError('too_large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

/** Décode le corps selon le jeu de caractères annoncé (UTF-8 par défaut). */
export function decodeBody(body: Buffer, contentType: string): string {
  const m = /charset=["']?([\w-]+)/i.exec(contentType);
  const label = m?.[1]?.toLowerCase() ?? 'utf-8';
  try {
    return new TextDecoder(label).decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}
