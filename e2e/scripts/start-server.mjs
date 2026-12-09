// Lance le serveur compilé (server/dist) pour les tests E2E, avec un DATA_DIR temporaire neuf
// à chaque exécution (base SQLite vierge). Prérequis : `npm run build` à la racine du dépôt.
//
// Le serveur affiche au démarrage un lien d'invitation administrateur (amorçage). Ce script le relève dans la
// sortie d'erreur et écrit l'état du serveur dans `e2e/.run/server-<port>.json` (DATA_DIR, clé de chiffrement,
// PUBLIC_URL, lien d'amorçage) : les helpers s'en servent pour créer des comptes (CLI `dist/cli.js invite`).
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const e2eDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const serverEntry = resolve(e2eDir, '../server/dist/index.js');
const webDist = resolve(e2eDir, '../web/dist');

for (const [path, what] of [
  [serverEntry, 'serveur'],
  [join(webDist, 'index.html'), 'frontend'],
]) {
  if (!existsSync(path)) {
    console.error(`Build du ${what} introuvable (${path}). Lancez d'abord « npm run build » à la racine du dépôt.`);
    process.exit(1);
  }
}

const port = process.env.E2E_PORT ?? '3100';
const dataDir = mkdtempSync(join(tmpdir(), 'fitwebapp-e2e-'));
const runDir = join(e2eDir, '.run');
const stateFile = join(runDir, `server-${port}.json`);
// Comptes de test mémorisés par les helpers : propres à cette base, donc effacés avec elle.
const accountsFile = join(runDir, `accounts-${port}.json`);
mkdirSync(runDir, { recursive: true });
rmSync(stateFile, { force: true });
rmSync(accountsFile, { force: true });

const state = {
  port: Number(port),
  dataDir,
  // Clé propre à l'exécution (base jetable).
  encryptionKey: randomBytes(32).toString('base64'),
  // WebAuthn exige « localhost » (contexte sécurisé, RP ID = nom d'hôte) et non 127.0.0.1.
  publicUrl: `http://localhost:${port}`,
  bootstrapUrl: null,
  // Phase 15 : secret du webhook Stripe propre à l'exécution (les specs signent elles-mêmes les événements).
  stripeWebhookSecret: `whsec_e2e_${randomBytes(18).toString('hex')}`,
};
const writeState = () => writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
writeState();
console.log(`[e2e] DATA_DIR temporaire : ${dataDir}`);

// Phase 19 : IA simulée (projet E2E « ia ») : faux service Anthropic sur la boucle locale, jamais le service réel.
const fakeAi = process.env.E2E_FAKE_AI === '1' ? await (await import('./fake-anthropic.mjs')).startFakeAnthropic() : null;
if (fakeAi) console.log(`[e2e] IA simulée : ${fakeAi.url}`);

// Aucun accès réseau réel : fetch et DNS bloqués hors boucle locale (voir no-network.mjs).
const noNetwork = pathToFileURL(resolve(e2eDir, 'scripts/no-network.mjs')).href;
const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', noNetwork, serverEntry], {
  cwd: e2eDir,
  stdio: ['ignore', 'inherit', 'pipe'],
  env: {
    ...process.env,
    PORT: port,
    DATA_DIR: dataDir,
    APP_ENCRYPTION_KEY: state.encryptionKey,
    PUBLIC_URL: state.publicUrl,
    WEB_DIST_DIR: webDist,
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
    // Aucun service externe réel pendant les E2E.
    ANTHROPIC_API_KEY: fakeAi ? 'sk-ant-e2e-simulee' : '',
    ...(fakeAi ? { ANTHROPIC_BASE_URL: fakeAi.url } : {}),
    EXERCISE_IMAGES_URL: 'http://127.0.0.1:9/',
    OFF_BASE_URL: 'http://127.0.0.1:9',
    OFF_SEARCH_URL: 'http://127.0.0.1:9/search',
    // Webhook Stripe actif ; aucun lien de don configuré au démarrage (page Soutenir « bientôt »).
    STRIPE_WEBHOOK_SECRET: state.stripeWebhookSecret,
  },
});

// Relève le lien d'amorçage (cadre texte écrit sur stderr) tout en relayant la sortie.
let pending = '';
child.stderr.on('data', (chunk) => {
  process.stderr.write(chunk);
  if (state.bootstrapUrl) return;
  pending += chunk.toString('utf8');
  const m = pending.match(/(https?:\/\/\S+\/invitation#[A-Za-z0-9_-]{43})/);
  if (m) {
    state.bootstrapUrl = m[1];
    writeState();
    pending = '';
  } else if (pending.length > 64_000) {
    pending = pending.slice(-4_000);
  }
});

const cleanup = () => {
  for (const p of [dataDir, stateFile, accountsFile]) {
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {
      /* ignoré */
    }
  }
};

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => {
  fakeAi?.close();
  cleanup();
  process.exit(code ?? (signal ? 0 : 1));
});
