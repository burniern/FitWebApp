// Build de production du backend.
// - bundle src/index.ts (+ shared/ importé par chemin relatif) → dist/index.js, src/cli.ts → dist/cli.js
// - les dépendances npm restent externes (installées dans l'image via npm ci --omit=dev)
// - les ressources lues à l'exécution (migrations SQL, données d'amorçage) sont copiées
//   dans dist/ en conservant la même arborescence relative que src/ :
//     src/db/migrations/*.sql → dist/db/migrations/*.sql
//     src/seed/*              → dist/seed/*
//   src/paths.ts résout ces chemins depuis import.meta.url, identique en dev (src/) et en prod (dist/).
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

await build({
  // index.js : serveur ; cli.js : commandes d'administration de secours (invitation, liste, désactivation).
  entryPoints: { index: join(root, 'src/index.ts'), cli: join(root, 'src/cli.ts') },
  outdir: dist,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  packages: 'external',
  sourcemap: true,
  logLevel: 'info',
});

cpSync(join(root, 'src/db/migrations'), join(dist, 'db/migrations'), { recursive: true });
if (existsSync(join(root, 'src/seed'))) {
  // Les modules .ts de src/seed (définitions des programmes) sont inclus dans le bundle, seules les données sont copiées.
  cpSync(join(root, 'src/seed'), join(dist, 'seed'), { recursive: true, filter: (src) => !src.endsWith('.ts') });
}
console.log('Ressources copiées : dist/db/migrations, dist/seed');
