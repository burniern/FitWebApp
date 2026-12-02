/**
 * Analyse de robots.txt (RFC 9309) : groupes d'agents (lignes `User-agent` consécutives), règles `Allow`/`Disallow`
 * avec jokers `*` et ancre `$`, règle la plus longue prioritaire, `Allow` en cas d'égalité. Le groupe propre à notre
 * agent (« FitWebApp ») prime ; sinon les groupes `*` (fusionnés). `Crawl-delay` du groupe retenu est exposé.
 */

export interface RobotsRule {
  allow: boolean;
  pattern: string;
}

export interface RobotsPolicy {
  rules: RobotsRule[];
  crawlDelayS: number | null;
}

interface Group {
  agents: string[];
  rules: RobotsRule[];
  crawlDelayS: number | null;
}

/** Normalise un motif ou un chemin : caractères non ASCII et espaces encodés, %xx en majuscules. */
function normalizePath(p: string): string {
  let out = '';
  for (const ch of p) {
    const code = ch.codePointAt(0)!;
    if (code > 0x7e || code <= 0x20) {
      out += [...Buffer.from(ch, 'utf8')].map((b) => `%${b.toString(16).toUpperCase().padStart(2, '0')}`).join('');
    } else {
      out += ch;
    }
  }
  return out.replace(/%[0-9a-f]{2}/gi, (m) => m.toUpperCase());
}

export function parseRobots(body: string, agent: string): RobotsPolicy {
  const groups: Group[] = [];
  let current: Group | null = null;
  let lastWasAgent = false;
  for (const rawLine of body.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelayS: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue; // règle hors groupe : ignorée
    if (field === 'allow' || field === 'disallow') {
      if (value === '') continue; // « Disallow: » vide = aucune restriction
      current.rules.push({ allow: field === 'allow', pattern: normalizePath(value) });
    } else if (field === 'crawl-delay') {
      const n = Number(value.replace(',', '.'));
      if (Number.isFinite(n) && n >= 0) current.crawlDelayS = Math.min(n, 60);
    }
  }
  const token = agent.toLowerCase();
  const own = groups.filter((g) => g.agents.some((a) => a === token || a.startsWith(`${token}/`)));
  const selected = own.length > 0 ? own : groups.filter((g) => g.agents.includes('*'));
  const delays = selected.map((g) => g.crawlDelayS).filter((d): d is number => d !== null);
  return { rules: selected.flatMap((g) => g.rules), crawlDelayS: delays.length ? Math.max(...delays) : null };
}

/** Le motif (avec `*` et `$`) correspond-il au début du chemin ? */
export function patternMatches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp(
    `^${body
      .split('*')
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}${anchored ? '$' : ''}`,
  );
  return re.test(path);
}

/** Chemin + requête autorisés par la politique (règle la plus longue ; `Allow` gagne à égalité). */
export function isPathAllowed(policy: RobotsPolicy, pathAndQuery: string): boolean {
  const path = normalizePath(pathAndQuery);
  if (path === '/robots.txt') return true;
  let best: RobotsRule | null = null;
  for (const rule of policy.rules) {
    if (!patternMatches(rule.pattern, path)) continue;
    if (
      !best ||
      rule.pattern.length > best.pattern.length ||
      (rule.pattern.length === best.pattern.length && rule.allow && !best.allow)
    ) {
      best = rule;
    }
  }
  return best ? best.allow : true;
}
