// Lance le backend (tsx watch) et le frontend (vite) en parallèle pour le développement.
//
// - APP_ENCRYPTION_KEY : générée au premier lancement et conservée dans server/data/dev-encryption-key
//   (même clé à chaque redémarrage, sinon les secrets TOTP de la base de développement seraient illisibles).
// - PUBLIC_URL : le navigateur ouvre le serveur Vite (http://localhost:5173), qui relaie /api vers le backend
//   en conservant l'en-tête Origin. C'est donc cette origine qui doit être acceptée par la protection CSRF et
//   par WebAuthn (RP ID « localhost » : les passkeys fonctionnent en HTTP sur localhost uniquement, pas sur
//   127.0.0.1). Les liens d'invitation affichés dans la console pointent aussi vers Vite.
// - Au premier démarrage (aucun administrateur), le backend affiche un lien d'invitation administrateur.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverDir = join(root, 'server');
// DATA_DIR est relatif au dossier server/ (npm --prefix server).
const dataDir = resolve(serverDir, process.env.DATA_DIR ?? './data');

function devEncryptionKey() {
  if (process.env.APP_ENCRYPTION_KEY) return process.env.APP_ENCRYPTION_KEY;
  const file = join(dataDir, 'dev-encryption-key');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  mkdirSync(dataDir, { recursive: true });
  const key = randomBytes(32).toString('base64');
  writeFileSync(file, `${key}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  console.log(`[dev] Clé de chiffrement de développement créée : ${file}`);
  return key;
}

const serverEnv = {
  ...process.env,
  DATA_DIR: dataDir,
  APP_ENCRYPTION_KEY: devEncryptionKey(),
  PUBLIC_URL: process.env.PUBLIC_URL ?? 'http://localhost:5173',
  // Accès direct au backend (sans Vite), par exemple pour tester le build servi par Fastify.
  EXTRA_ORIGINS: process.env.EXTRA_ORIGINS ?? 'http://localhost:3000',
};

const procs = [
  spawn('npm', ['run', 'dev', '--prefix', 'server'], { stdio: 'inherit', env: serverEnv }),
  spawn('npm', ['run', 'dev', '--prefix', 'web'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
