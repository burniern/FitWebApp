/**
 * Microdonnées schema.org (`itemscope`/`itemtype`/`itemprop`) : repli lorsque la page ne publie pas de JSON-LD
 * `Recipe` (cas de Swissmilk, vérifié le 2026-12-02). Petit analyseur HTML tolérant, sans exécution de script :
 * seules les valeurs texte et les attributs `content`/`src`/`href`/`datetime` sont lus.
 */

interface El {
  tag: string;
  attrs: Map<string, string>;
  children: Array<El | string>;
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'math', 'iframe']);
const BLOCK = new Set(['br', 'p', 'div', 'li', 'tr', 'td', 'th', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'section', 'header', 'footer']);
const MAX_NODES = 200_000;

function parseAttrs(s: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const re = /([^\s=/"'<>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    const name = m[1]!.toLowerCase();
    if (!attrs.has(name)) attrs.set(name, m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Arbre HTML simplifié (balises non fermées tolérées, scripts/styles ignorés). */
export function parseHtmlTree(html: string): El {
  const root: El = { tag: '#root', attrs: new Map(), children: [] };
  const stack: El[] = [root];
  const re = /<!--[\s\S]*?-->|<!\w[^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (++count > MAX_NODES) break;
    const top = stack[stack.length - 1]!;
    if (m.index > last) top.children.push(html.slice(last, m.index));
    last = re.lastIndex;
    if (!m[2]) continue; // commentaire / doctype
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const idx = stack.map((e) => e.tag).lastIndexOf(tag);
      if (idx > 0) stack.length = idx;
      continue;
    }
    if (SKIP.has(tag)) {
      const close = new RegExp(`</${tag}\\s*>`, 'ig');
      close.lastIndex = re.lastIndex;
      const c = close.exec(html);
      last = re.lastIndex = c ? close.lastIndex : html.length;
      continue;
    }
    const el: El = { tag, attrs: parseAttrs(m[3] ?? ''), children: [] };
    top.children.push(el);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3] ?? '')) stack.push(el);
  }
  if (last < html.length) stack[stack.length - 1]!.children.push(html.slice(last));
  return root;
}

function textContent(el: El): string {
  let out = '';
  for (const c of el.children) {
    if (typeof c === 'string') out += c;
    else if (BLOCK.has(c.tag)) out += ` ${textContent(c)} `;
    else out += textContent(c);
  }
  return out;
}

function propValue(el: El): string {
  const a = el.attrs;
  switch (el.tag) {
    case 'meta':
      return a.get('content') ?? '';
    case 'img':
    case 'source':
    case 'video':
    case 'audio':
    case 'embed':
      return a.get('src') ?? '';
    case 'a':
    case 'link':
    case 'area':
      return a.get('href') ?? '';
    case 'time':
      return a.get('datetime') ?? textContent(el);
    case 'data':
    case 'meter':
      return a.get('value') ?? textContent(el);
    default:
      return a.has('content') ? a.get('content')! : textContent(el);
  }
}

type Item = Record<string, unknown>;

function addProp(item: Item, name: string, value: unknown): void {
  const cur = item[name];
  if (cur === undefined) item[name] = value;
  else if (Array.isArray(cur) && (cur as unknown[] & { __multi?: true }).__multi) (cur as unknown[]).push(value);
  else {
    const arr: unknown[] & { __multi?: true } = [cur, value];
    arr.__multi = true;
    item[name] = arr;
  }
}

/** Propriétés d'un élément `itemscope` (les portées imbriquées deviennent des objets). */
function readItem(scope: El): Item {
  const type = scope.attrs.get('itemtype') ?? '';
  const item: Item = { '@type': type.split(/\s+/)[0]?.replace(/^.*[/#]/, '') ?? '' };
  const visit = (el: El) => {
    for (const c of el.children) {
      if (typeof c === 'string') continue;
      const props = (c.attrs.get('itemprop') ?? '').split(/\s+/).filter(Boolean);
      const nested = c.attrs.has('itemscope');
      if (props.length) {
        const value = nested ? readItem(c) : propValue(c);
        for (const p of props) addProp(item, p, value);
      }
      if (!nested) visit(c);
    }
  };
  visit(scope);
  return item;
}

/** Objets Recipe (forme proche du JSON-LD) trouvés en microdonnées. */
export function extractMicrodataRecipes(html: string): Item[] {
  if (!/itemtype\s*=\s*["']?https?:\/\/(?:www\.)?schema\.org\/Recipe/i.test(html)) return [];
  const root = parseHtmlTree(html);
  const out: Item[] = [];
  const walk = (el: El) => {
    for (const c of el.children) {
      if (typeof c === 'string') continue;
      if (c.attrs.has('itemscope') && /schema\.org\/Recipe\b/i.test(c.attrs.get('itemtype') ?? '')) {
        out.push(readItem(c));
        if (out.length >= 5) return;
        continue;
      }
      walk(c);
    }
  };
  walk(root);
  return out;
}
