/** Récupération sûre (SSRF), robots.txt, limitation de débit, caches. Réseau et DNS toujours simulés. */
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { isPublicIp } from '../src/services/netGuard';
import { FetchRefusedError, PAGE_MAX_BYTES, RecipeFetcher, USER_AGENT } from '../src/services/recipeFetcher';
import { fakeDns, fakeTime, fakeWeb, html, redirect, text, type Route } from './batch.helpers';

const SITES = ['marmiton.org', 'swissmilk.ch'];
const PAGE = 'https://www.marmiton.org/recettes/recette_a_1.aspx';

function make(routes: Record<string, Route>, dns = fakeDns(), opts: { timeoutMs?: number } = {}) {
  const db = openDb(':memory:');
  migrate(db);
  const web = fakeWeb(routes);
  const time = fakeTime();
  const clock = { now: new Date('2026-12-02T10:00:00Z') };
  const fetcher = new RecipeFetcher({
    db,
    fetch: web.fetch,
    lookup: dns,
    sites: SITES,
    now: () => clock.now,
    sleep: time.sleep,
    monotonic: time.monotonic,
    timeoutMs: opts.timeoutMs,
  });
  return { db, fetcher, web, dns, time, clock };
}

async function refusal(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof FetchRefusedError) return err.reason;
    throw err;
  }
  throw new Error('aucune erreur');
}

describe('adresses IP', () => {
  it('publiques acceptées, privées/boucle/lien local/ULA/CGNAT/mappées refusées', () => {
    for (const ip of ['151.101.1.1', '2a04:4e42::1', '8.8.8.8']) expect(isPublicIp(ip), ip).toBe(true);
    for (const ip of [
      '127.0.0.1', '10.0.0.5', '172.16.3.4', '192.168.1.10', '169.254.169.254', '100.100.1.1', '0.0.0.0', '224.0.0.1',
      '::1', '::', 'fe80::1', 'fd00::1', 'fc12::3', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::a00:1', 'pas-une-ip',
      '::7f00:1', '::127.0.0.1', '::a00:5', '::ffff:0:7f00:1', '3fff::1', '2001:db8::1', 'ff02::1', '255.255.255.255',
    ]) {
      expect(isPublicIp(ip), ip).toBe(false);
    }
  });
});

describe('RecipeFetcher', () => {
  it('page autorisée : User-Agent identifiable, redirect manuel, robots.txt consulté une fois (cache)', async () => {
    const { fetcher, web } = make({
      [PAGE]: () => html('<html>ok</html>'),
      'https://www.marmiton.org/robots.txt': () => text('User-agent: *\nDisallow: /prive/'),
    });
    const page = await fetcher.fetchPage(PAGE);
    expect(page).toEqual({ finalUrl: PAGE, html: '<html>ok</html>' });
    await fetcher.fetchPage(PAGE);
    expect(web.calls.map((c) => c.url)).toEqual(['https://www.marmiton.org/robots.txt', PAGE, PAGE]);
    expect(web.calls[1]!.headers['user-agent']).toBe(USER_AGENT);
    expect(USER_AGENT).toBe('FitWebApp/1.0 (usage personnel)');
  });

  it('http, port, identifiants, IP littérale, domaine non autorisé (y compris sous-domaine) : refusés sans requête', async () => {
    const { fetcher, web } = make({});
    expect(await refusal(fetcher.fetchPage('http://www.marmiton.org/a'))).toBe('protocol');
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org:8443/a'))).toBe('port');
    expect(await refusal(fetcher.fetchPage('https://u:p@www.marmiton.org/a'))).toBe('credentials');
    expect(await refusal(fetcher.fetchPage('https://151.101.1.1/a'))).toBe('host');
    expect(await refusal(fetcher.fetchPage('https://evil.example/a'))).toBe('host');
    expect(await refusal(fetcher.fetchPage('https://api.marmiton.org/a'))).toBe('host');
    expect(await refusal(fetcher.fetchPage('https://marmiton.org.evil.example/a'))).toBe('host');
    expect(await refusal(fetcher.fetchPage('file:///etc/passwd'))).toBe('protocol');
    expect(web.calls).toEqual([]);
  });

  it('IP privée via DNS : refusée avant toute connexion', async () => {
    const { fetcher, web } = make({ [PAGE]: () => html('x') }, fakeDns({ 'www.marmiton.org': ['151.101.1.1', '10.0.0.7'] }));
    expect(await refusal(fetcher.fetchPage(PAGE))).toBe('private_ip');
    expect(web.calls).toEqual([]);
    const { fetcher: f2 } = make({}, fakeDns({ 'www.marmiton.org': ['::1'] }));
    expect(await refusal(f2.fetchPage(PAGE))).toBe('private_ip');
  });

  it('redirection vers un domaine externe ou une IP privée : refusée ; interne : suivie et revérifiée', async () => {
    const { fetcher, web } = make({
      [PAGE]: () => redirect('https://evil.example/steal'),
      'https://www.marmiton.org/b': () => redirect('/c', 301),
      'https://www.marmiton.org/c': () => html('final'),
      'https://www.marmiton.org/d': () => redirect('https://intra.marmiton.org/'),
    });
    expect(await refusal(fetcher.fetchPage(PAGE))).toBe('host');
    expect(web.calls.some((c) => c.url.includes('evil'))).toBe(false);
    expect(await fetcher.fetchPage('https://www.marmiton.org/b')).toEqual({ finalUrl: 'https://www.marmiton.org/c', html: 'final' });
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org/d'))).toBe('host');
    const dns = fakeDns({ 'marmiton.org': ['192.168.0.1'] });
    const { fetcher: f2 } = make({ [PAGE]: () => redirect('https://marmiton.org/x') }, dns);
    expect(await refusal(f2.fetchPage(PAGE))).toBe('private_ip');
  });

  it('trop de redirections', async () => {
    const routes: Record<string, Route> = {};
    for (let i = 0; i < 6; i++) routes[`https://www.marmiton.org/r${i}`] = () => redirect(`/r${i + 1}`);
    const { fetcher } = make(routes);
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org/r0'))).toBe('too_many_redirects');
  });

  it('page > 3 Mo : lecture interrompue (en-tête ou flux)', async () => {
    const { fetcher } = make({
      [PAGE]: () => html('x', 200, { 'content-length': String(PAGE_MAX_BYTES + 1) }),
      'https://www.marmiton.org/flux': () => {
        let sent = 0;
        const chunk = new Uint8Array(512 * 1024).fill(65);
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent > 10 * 1024 * 1024) controller.close();
            else {
              sent += chunk.length;
              controller.enqueue(chunk);
            }
          },
        });
        return new Response(stream, { headers: { 'content-type': 'text/html' } });
      },
    });
    expect(await refusal(fetcher.fetchPage(PAGE))).toBe('too_large');
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org/flux'))).toBe('too_large');
  });

  it('délai dépassé', async () => {
    const { fetcher } = make(
      {
        [PAGE]: (init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      },
      fakeDns(),
      { timeoutMs: 20 },
    );
    expect(await refusal(fetcher.fetchPage(PAGE))).toBe('timeout');
  });

  it('type de contenu inattendu, statut HTTP en erreur', async () => {
    const { fetcher } = make({
      [PAGE]: () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
      'https://www.marmiton.org/500': () => html('err', 500),
    });
    expect(await refusal(fetcher.fetchPage(PAGE))).toBe('content_type');
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org/500'))).toBe('http');
  });

  it('robots.txt : chemin interdit refusé ; robots.txt indisponible (5xx) → tout refusé ; 404 → tout permis', async () => {
    const { fetcher, web } = make({
      'https://www.marmiton.org/robots.txt': () => text('User-agent: *\nDisallow: /recettes/recherche.aspx?aqt=*page*'),
      'https://www.swissmilk.ch/robots.txt': () => text('panne', 503),
      'https://www.marmiton.org/recettes/recherche.aspx?aqt=curry': () => html('ok'),
    });
    expect((await fetcher.fetchPage('https://www.marmiton.org/recettes/recherche.aspx?aqt=curry')).html).toBe('ok');
    expect(await refusal(fetcher.fetchPage('https://www.marmiton.org/recettes/recherche.aspx?aqt=curry&page=2'))).toBe('robots');
    expect(await refusal(fetcher.fetchPage('https://www.swissmilk.ch/fr/'))).toBe('robots');
    expect(web.calls.filter((c) => c.url.includes('page=2'))).toEqual([]);
    const { fetcher: f2 } = make({ [PAGE]: () => html('libre') });
    expect((await f2.fetchPage(PAGE)).html).toBe('libre');
  });

  it('robots.txt : cache 24 h en base', async () => {
    const { fetcher, web, clock } = make({
      'https://www.marmiton.org/robots.txt': () => text('User-agent: *\nDisallow:'),
      [PAGE]: () => html('ok'),
    });
    await fetcher.fetchPage(PAGE);
    clock.now = new Date(clock.now.getTime() + 23 * 3600 * 1000);
    await fetcher.fetchPage(PAGE);
    expect(web.calls.filter((c) => c.url.endsWith('robots.txt'))).toHaveLength(1);
    clock.now = new Date(clock.now.getTime() + 2 * 3600 * 1000);
    await fetcher.fetchPage(PAGE);
    expect(web.calls.filter((c) => c.url.endsWith('robots.txt'))).toHaveLength(2);
  });

  it('au plus 1 requête par seconde et par site (Crawl-delay respecté s’il est plus long)', async () => {
    const { fetcher, time } = make({
      'https://www.marmiton.org/robots.txt': () => text('User-agent: *\nCrawl-delay: 3'),
      [PAGE]: () => html('ok'),
      'https://www.swissmilk.ch/a': () => html('ok'),
    });
    await fetcher.fetchPage(PAGE); // robots + page
    await fetcher.fetchPage(PAGE);
    await fetcher.fetchPage('https://www.swissmilk.ch/a'); // autre site : robots (404) + page
    expect(time.slept).toEqual([1000, 3000, 1000]);
  });

  it('image : hôte d’image enregistré accepté, autre hôte refusé', async () => {
    const { fetcher } = make({
      'https://assets.afcdn.com/a.jpg': () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 1]), { headers: { 'content-type': 'image/jpeg' } }),
    });
    expect((await fetcher.fetchImage('https://assets.afcdn.com/a.jpg', 'assets.afcdn.com')).body.length).toBe(4);
    expect(await refusal(fetcher.fetchImage('https://assets.afcdn.com/a.jpg', null))).toBe('host');
    expect(await refusal(fetcher.fetchImage('https://169.254.169.254/latest', '169.254.169.254'))).toBe('host');
  });
});
