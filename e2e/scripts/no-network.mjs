// Préchargé dans le serveur E2E (`node --import`) : AUCUN accès réseau réel pendant les tests.
// - `fetch` refuse tout hôte autre que la boucle locale (sites de recettes, Open Food Facts, GitHub…) ;
// - la résolution DNS (`node:dns/promises`, utilisée par le garde SSRF du batch cooking) échoue pour tout nom
//   autre que « localhost » : les sources de recherche échouent proprement, sans requête sortante.
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';

const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const host = new URL(raw).hostname;
  if (!LOCAL.has(host)) throw new TypeError(`Réseau désactivé pendant les tests E2E (${host}).`);
  return realFetch(input, init);
};

const realLookup = dns.promises.lookup;
dns.promises.lookup = async (hostname, ...rest) => {
  if (!LOCAL.has(hostname)) {
    const err = new Error(`getaddrinfo ENOTFOUND ${hostname} (réseau désactivé pendant les tests E2E)`);
    err.code = 'ENOTFOUND';
    throw err;
  }
  return realLookup(hostname, ...rest);
};
syncBuiltinESMExports();
