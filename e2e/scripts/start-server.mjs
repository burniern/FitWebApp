// Lance le serveur compilé (server/dist) pour les tests E2E, avec un DATA_DIR temporaire neuf
// à chaque exécution (base SQLite vierge). Prérequis : `npm run build` à la racine du dépôt.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const dataDir = mkdtempSync(join(tmpdir(), 'fitwebapp-e2e-'));
console.log(`[e2e] DATA_DIR temporaire : ${dataDir}`);

const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', serverEntry], {
  cwd: e2eDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    APP_PASSWORD: process.env.APP_PASSWORD ?? 'e2e-secret',
    PORT: process.env.E2E_PORT ?? '3100',
    DATA_DIR: dataDir,
    WEB_DIST_DIR: webDist,
    COOKIE_SECURE: 'false',
    LOG_LEVEL: process.env.LOG_LEVEL ?? 'warn',
    // Aucun service externe réel pendant les E2E.
    ANTHROPIC_API_KEY: '',
    EXERCISE_IMAGES_URL: 'http://127.0.0.1:9/',
    OFF_BASE_URL: 'http://127.0.0.1:9',
    OFF_SEARCH_URL: 'http://127.0.0.1:9/search',
  },
});

const cleanup = () => {
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* ignoré */
  }
};

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code, signal) => {
  cleanup();
  process.exit(code ?? (signal ? 0 : 1));
});
