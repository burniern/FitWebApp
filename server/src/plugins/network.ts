/**
 * Adresse IP cliente et protocole (docs/SECURITE.md §4) : `trustProxy` générique désactivé. `CF-Connecting-IP`
 * (et `X-Forwarded-Proto`) ne sont crus que si la connexion provient d'un proxy de confiance (`TRUSTED_PROXIES`,
 * par défaut la boucle locale seulement ; en production l'adresse fixe de `cloudflared`, 172.30.97.2, donnée par
 * docker-compose.yml) ; sinon l'IP de la socket fait foi.
 */
import { BlockList, isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/** `::ffff:1.2.3.4` → `1.2.3.4`. */
export function normalizeIp(ip: string | undefined | null): string {
  if (!ip) return '';
  const v = ip.trim();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(v);
  return mapped ? mapped[1]! : v;
}

/** Liste d'adresses / plages CIDR (validées par la configuration). */
export function buildBlockList(cidrs: readonly string[]): BlockList {
  const list = new BlockList();
  for (const c of cidrs) {
    const [addr, prefix] = c.split('/');
    const family = isIP(addr ?? '');
    if (!family || !addr) continue;
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(prefix), type);
  }
  return list;
}

export function ipInList(list: BlockList, ip: string): boolean {
  const family = isIP(ip);
  if (!family) return false;
  return list.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

declare module 'fastify' {
  interface FastifyRequest {
    /** IP de la socket (proxy éventuel). */
    socketIp: string;
    /** IP du client (CF-Connecting-IP si la socket est un proxy de confiance). */
    clientIp: string;
    /** Requête reçue en HTTPS (directement ou via un proxy de confiance). */
    isHttps: boolean;
  }
}

export function registerNetwork(app: FastifyInstance): void {
  const trusted = buildBlockList(app.deps.config.trustedProxies);
  app.decorateRequest('socketIp', '');
  app.decorateRequest('clientIp', '');
  app.decorateRequest('isHttps', false);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    const socketIp = normalizeIp(request.socket.remoteAddress);
    request.socketIp = socketIp;
    request.clientIp = socketIp;
    request.isHttps = Boolean((request.socket as { encrypted?: boolean }).encrypted);
    if (ipInList(trusted, socketIp)) {
      const header = request.headers['cf-connecting-ip'];
      const forwarded = normalizeIp(typeof header === 'string' ? header : undefined);
      if (forwarded && isIP(forwarded)) request.clientIp = forwarded;
      const proto = request.headers['x-forwarded-proto'];
      const first = (typeof proto === 'string' ? proto : '').split(',')[0]?.trim().toLowerCase();
      if (first === 'https') request.isHttps = true;
    }
  });
}
