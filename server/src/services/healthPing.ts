/**
 * Ping sortant vers un service de supervision « dead man's switch » (Healthchecks.io, Uptime Kuma « Push »…).
 * Facultatif : sans HEALTHCHECK_PING_URL, rien n'est envoyé. L'URL vient uniquement de l'environnement (jamais d'un
 * utilisateur) et son hôte doit figurer dans une liste d'hôtes autorisés (protection SSRF, comme les services push) :
 * hc-ping.com par défaut, plus HEALTHCHECK_ALLOWED_HOSTS (instance auto-hébergée, par exemple Uptime Kuma sur le NAS).
 * Aucun contenu n'est transmis (pas de corps, pas de détail d'erreur) ; les redirections sont refusées.
 */
import type { FetchFn } from '../types';

/** Hôtes acceptés sans configuration (Healthchecks.io, service hébergé). */
export const DEFAULT_PING_HOSTS: readonly string[] = ['hc-ping.com'];

/** Délai maximal d'un ping (le service de supervision ne doit jamais ralentir l'application). */
export const PING_TIMEOUT_MS = 10_000;

/** Nom d'hôte normalisé (minuscules, sans point final) ; les adresses IPv6 gardent leurs crochets. */
function normalizeHost(host: string): string {
  return host.trim().toLowerCase().replace(/\.$/, '');
}

/**
 * Vrai si l'URL de ping est acceptable : https vers un hôte autorisé, ou http uniquement vers un hôte ajouté
 * explicitement dans HEALTHCHECK_ALLOWED_HOSTS (instance sur le réseau local). Jamais d'identifiants dans l'URL.
 */
export function isAllowedPingUrl(value: string, extraHosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.username || url.password || url.hash) return false;
  if (value.length > 500) return false;
  const host = normalizeHost(url.hostname);
  const extra = extraHosts.map(normalizeHost);
  if (url.protocol === 'https:') return DEFAULT_PING_HOSTS.includes(host) || extra.includes(host);
  if (url.protocol === 'http:') return extra.includes(host);
  return false;
}

/** Hôte d'une entrée de HEALTHCHECK_ALLOWED_HOSTS valide (nom DNS, IPv4 ou IPv6 entre crochets ; sans port ni chemin). */
export function isValidPingHost(host: string): boolean {
  const h = normalizeHost(host);
  if (/^\[[0-9a-f:.]+\]$/.test(h)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return h.split('.').every((p) => Number(p) <= 255);
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(h);
}

export type PingStatus = 'success' | 'fail';

/**
 * URL effectivement appelée selon le résultat :
 * - Uptime Kuma (chemin `/api/push/<jeton>`) : paramètres `status=up|down` et `msg=OK|fail` ;
 * - Healthchecks.io et compatibles : l'URL telle quelle pour un succès, suffixe `/fail` pour un échec.
 */
export function pingTarget(base: string, status: PingStatus): string {
  const url = new URL(base);
  if (/\/api\/push\/[^/]+\/?$/.test(url.pathname)) {
    url.searchParams.set('status', status === 'success' ? 'up' : 'down');
    url.searchParams.set('msg', status === 'success' ? 'OK' : 'fail');
    return url.toString();
  }
  if (status === 'fail') url.pathname = `${url.pathname.replace(/\/+$/, '')}/fail`;
  return url.toString();
}

export interface PingResult {
  ok: boolean;
  /** Code HTTP reçu, ou null (réseau, délai dépassé, URL refusée). */
  status: number | null;
}

/**
 * Envoie un ping (GET sans corps). Ne lève jamais d'exception : un service de supervision injoignable ne doit pas
 * perturber l'application. L'hôte est revérifié à chaque appel (défense en profondeur).
 */
export async function sendPing(
  fetchFn: FetchFn,
  base: string,
  status: PingStatus,
  extraHosts: readonly string[],
): Promise<PingResult> {
  if (!isAllowedPingUrl(base, extraHosts)) return { ok: false, status: null };
  try {
    const res = await fetchFn(pingTarget(base, status), {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
      headers: { 'user-agent': 'FitWebApp-healthcheck' },
    });
    // Corps ignoré (« OK ») : on le consomme pour libérer la connexion.
    await res.arrayBuffer().catch(() => undefined);
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: null };
  }
}
