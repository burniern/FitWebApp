/**
 * Garde-fou i18n : aucune clé de traduction orpheline (présente dans `locales/fr` mais jamais utilisée).
 *
 * Heuristique (sans exécuter le code) : une clé est utilisée si son chemin apparaît comme chaîne littérale dans le
 * code source hors tests (`'a.b'`, `'ns:a.b'`), ou si elle est sous un préfixe dynamique (`` `a.b.${x}` ``,
 * `'a.b.' + x`). Les suffixes de pluriel (`_one`, `_other`…) et de contexte pays (`_CH`…) sont ignorés.
 * Une clé partagée par deux espaces de noms peut masquer une orpheline : le test reste une borne basse.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NAMESPACES } from './namespaces';

const SRC = join(__dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const abs = join(dir, f);
    if (statSync(abs).isDirectory()) return f === 'locales' ? [] : sourceFiles(abs);
    return /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) ? [abs] : [];
  });
}

function keys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj)
    .filter(([k]) => k !== '_status')
    .flatMap(([k, v]) => {
      const path = prefix ? `${prefix}.${k}` : k;
      return v && typeof v === 'object' ? keys(v as Record<string, unknown>, path) : [path];
    });
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('clés de traduction orphelines', () => {
  const code = sourceFiles(SRC)
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  const dynamic = new Set<string>();
  for (const m of code.matchAll(/[`'"]((?:[a-z]+:)?[\w.]+\.)\$\{/g)) dynamic.add(m[1] as string);
  for (const m of code.matchAll(/[`'"]((?:[a-z]+:)?[\w.]+\.)[`'"]\s*\+/g)) dynamic.add(m[1] as string);

  it('chaque clé française est utilisée par le code', () => {
    const orphans: string[] = [];
    for (const ns of NAMESPACES) {
      const fr = JSON.parse(readFileSync(join(SRC, 'locales', 'fr', `${ns}.json`), 'utf8')) as Record<string, unknown>;
      for (const key of keys(fr)) {
        const base = key.replace(/_(zero|one|two|few|many|other)$/, '');
        const candidates = new Set([base, base.replace(/_[A-Z]{2}$/, '')]);
        const literal = [...candidates].some((c) => new RegExp(`[\`'"](?:${ns}:)?${escape(c)}[\`'"]`).test(code));
        const dyn = [...dynamic].some((d) => {
          const [dNs, dPath] = d.includes(':') ? (d.split(':') as [string, string]) : [ns, d];
          return dNs === ns && base.startsWith(dPath);
        });
        if (!literal && !dyn) orphans.push(`${ns}:${key}`);
      }
    }
    expect(orphans, orphans.join('\n')).toEqual([]);
    // Une expression régulière par clé sur tout le code (≈ 3 s seul) : marge pour une machine chargée (CI, tests parallèles).
  }, 30_000);
});
