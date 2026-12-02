/**
 * Protections SSRF des récupérations sortantes (batch cooking) : adresses IP publiques uniquement, hôtes autorisés.
 */
import { BlockList, isIP } from 'node:net';

// Deux listes distinctes : une BlockList unique ferait correspondre toute IPv4 aux règles IPv6 « IPv4 mappée ».
const blocked = new BlockList();
const blocked6 = new BlockList();
// IPv4 non publiques : « ce réseau », privées, CGNAT (Tailscale), boucle, lien local, IETF, documentation,
// tests de performance, multicast, réservées, diffusion.
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
// IPv6 non publiques : non spécifiée, boucle, IPv4 compatible, IPv4 mappée/traduite (vérifiée à part), discard, documentation,
// ULA, lien local, site local (obsolète), multicast, 6to4/Teredo (encapsulation d'IPv4 arbitraire).
for (const [net, prefix] of [
  ['::', 96], // non spécifiée, boucle et IPv4 « compatible » obsolète (::a.b.c.d → ex. ::7f00:1 = 127.0.0.1)
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 32],
  ['2001:db8::', 32],
  ['3fff::', 20],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  blocked6.addSubnet(net, prefix, 'ipv6');
}

/** IPv4 contenue dans une IPv6 mappée (::ffff:a.b.c.d ou ::ffff:xxxx:xxxx), sinon null. */
function embeddedIpv4(ip: string): string | null {
  const m = /^::ffff:(?:0:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (m) return m[1]!;
  const h = /^::ffff:(?:0:)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(ip);
  if (h) {
    const a = parseInt(h[1]!, 16);
    const b = parseInt(h[2]!, 16);
    return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`;
  }
  return null;
}

/** Vrai si l'adresse est une IP publique routable (jamais privée, locale, lien local, ULA, réservée…). */
export function isPublicIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family === 6) {
    const v4 = embeddedIpv4(ip);
    if (v4 !== null) return false; // IPv4 mappée : refusée (aucun site légitime ne la renvoie)
    return !blocked6.check(ip, 'ipv6');
  }
  return false;
}

/** Hôte autorisé : exactement un domaine de la liste ou « www. » + domaine. */
export function isAllowedSiteHost(host: string, sites: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return sites.some((d) => h === d || h === `www.${d}`);
}

/** Domaine de la liste correspondant à l'hôte (sans « www. »), ou null. */
export function siteOfHost(host: string, sites: readonly string[]): string | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  return sites.find((d) => h === d || h === `www.${d}`) ?? null;
}
