import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Parcourt web/src (sans ce fichier) à la recherche de constructions qui injecteraient du HTML brut. */
function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return sources(p);
    return /\.(ts|tsx)$/.test(name) && !p.endsWith('security.test.ts') ? [p] : [];
  });
}

describe('XSS : aucun HTML brut', () => {
  const root = join(__dirname);
  const files = sources(root);
  // Motifs assemblés pour ne pas figurer en clair dans ce fichier.
  const forbidden = ['dangerously' + 'SetInnerHTML', '.inner' + 'HTML', '.outer' + 'HTML', 'insertAdjacent' + 'HTML', 'document.' + 'write('];

  it('analyse bien les sources', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(forbidden)('« %s » n’apparaît dans aucun fichier de web/src', (pattern) => {
    const offenders = files.filter((f) => readFileSync(f, 'utf8').includes(pattern));
    expect(offenders).toEqual([]);
  });
});
