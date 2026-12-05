#!/usr/bin/env node
/**
 * FitWebApp — tests de charge reproductibles (docs/PERFORMANCE.md). Aucune dépendance : Node 22+ seulement.
 *
 * Démarre un serveur de test (base vierge, comptes de test créés directement en base), un faux Open Food Facts
 * local (réponse vide immédiate : aucun appel réseau réel), puis mesure en boucle fermée (C clients simultanés,
 * chacun enchaîne les requêtes sans pause) les parcours : connexion, tableau de bord, recherche d'aliments, ajout
 * au journal, enregistrement d'une séance, et un mélange réaliste. Résultats : débit, p50, p95, p99, max, erreurs.
 *
 *   npm run build                                   # prérequis du mode « local »
 *   node load/run.mjs                               # serveur Node local (server/dist)
 *   node load/run.mjs --docker --image fitwebapp:local --cpus 1 --memory 512m   # « NAS » simulé (limites Docker)
 *   node load/run.mjs --smoke                       # mini test de fumée (quelques secondes, code de sortie)
 *
 * Avant les mesures, chaque compte reçoit un historique réaliste par l'API (--history-days jours : 6 aliments par jour,
 * une séance de 12 séries tous les 2 jours), pour que les lectures portent sur des volumes de données crédibles.
 *
 * Options : --duration S (défaut 15) · --connections 1,10,25,50 · --users 50 · --history-days 90
 *           --scenarios dashboard,recherche,…
 *           --port 3990 · --json fichier.json
 * Jamais contre une instance réelle : le script crée des comptes et écrit des données.
 */
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir, cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { values: opt } = parseArgs({
  options: {
    docker: { type: 'boolean', default: false },
    image: { type: 'string', default: 'fitwebapp:local' },
    cpus: { type: 'string', default: '1' },
    memory: { type: 'string', default: '512m' },
    duration: { type: 'string', default: '15' },
    connections: { type: 'string', default: '1,10,25,50' },
    users: { type: 'string', default: '50' },
    'history-days': { type: 'string', default: '90' },
    scenarios: { type: 'string', default: 'connexion,dashboard,recherche,journal,seance,mixte' },
    port: { type: 'string', default: '3990' },
    json: { type: 'string' },
    smoke: { type: 'boolean', default: false },
    // Mode local : profil CPU du serveur (fichier .cpuprofile dans load/results, à ouvrir dans Chrome DevTools).
    profile: { type: 'boolean', default: false },
  },
});
if (opt.smoke) {
  opt.duration = '3';
  opt.connections = '5';
  opt.users = '5';
  opt['history-days'] = '7';
}
const PORT = Number(opt.port);
const BASE = `http://127.0.0.1:${PORT}`;
const DURATION_MS = Number(opt.duration) * 1000;
const CONNECTIONS = opt.connections.split(',').map(Number);
const USERS = Number(opt.users);
const HISTORY_DAYS = Number(opt['history-days']);
const SCENARIOS = opt.scenarios.split(',');
const PASSWORD = `charge-${randomBytes(9).toString('base64url')}`;
const LEGAL_VERSION = '2026-12-02';
const ORIGIN = 'http://localhost:3000';
const HEADERS = { 'content-type': 'application/json', 'x-fw-requested-with': 'fitwebapp', origin: ORIGIN };

const log = (...a) => console.error('[charge]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────── Faux Open Food Facts (aucun appel réseau réel) ───────────────────────
const off = createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(req.url?.startsWith('/search') ? '{"hits":[]}' : '{"status":0}');
});
await new Promise((r) => off.listen(0, opt.docker ? '0.0.0.0' : '127.0.0.1', r));
const OFF_PORT = off.address().port;

// ─────────────────────── Serveur de test ───────────────────────
const dataDir = mkdtempSync(join(tmpdir(), 'fitwebapp-charge-'));
chmodSync(dataDir, 0o777);
const offHost = opt.docker ? 'host.docker.internal' : '127.0.0.1';
const env = {
  APP_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  PUBLIC_URL: ORIGIN,
  TZ: 'Europe/Zurich',
  LEGAL_VERSION,
  SIGNUP_MODE: 'invite_only',
  NODE_ENV: 'production',
  LOG_LEVEL: 'warn',
  EXERCISE_IMAGES_URL: 'http://127.0.0.1:9/',
  OFF_BASE_URL: `http://${offHost}:${OFF_PORT}`,
  OFF_SEARCH_URL: `http://${offHost}:${OFF_PORT}/search`,
};
let server = null;
let containerId = null;

async function startServer() {
  if (opt.docker) {
    const args = ['run', '-d', '--rm', '--cpus', opt.cpus, '--memory', opt.memory, '--read-only', '--tmpfs', '/tmp:size=64m',
      '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--add-host', 'host.docker.internal:host-gateway',
      '-p', `127.0.0.1:${PORT}:3000`, '-v', `${dataDir}:/data`];
    for (const [k, v] of Object.entries(env)) args.push('-e', `${k}=${v}`);
    args.push('-e', 'NODE_ENV=production', opt.image);
    containerId = execFileSync('docker', args, { encoding: 'utf8' }).trim();
  } else {
    const prof = opt.profile ? ['--cpu-prof', `--cpu-prof-dir=${join(ROOT, 'load', 'results')}`] : [];
    server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', ...prof, join(ROOT, 'server/dist/index.js')], {
      env: { PATH: process.env.PATH, ...env, DATA_DIR: dataDir, PORT: String(PORT), WEB_DIST_DIR: join(ROOT, 'web/dist') },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
  const t0 = Date.now();
  for (;;) {
    try {
      if ((await fetch(`${BASE}/api/health`)).ok) break;
    } catch {}
    if (Date.now() - t0 > 90_000) throw new Error('serveur non démarré');
    await sleep(250);
  }
  return Date.now() - t0;
}

function stopServer() {
  if (containerId) {
    try {
      execFileSync('docker', ['stop', '-t', '30', containerId], { stdio: 'ignore' });
    } catch {}
  }
  if (server && server.exitCode === null) server.kill('SIGTERM');
  off.close();
}
process.on('exit', stopServer);
process.on('SIGINT', () => process.exit(130));

function serverMemoryMb() {
  try {
    if (containerId) {
      const s = execFileSync('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', containerId], { encoding: 'utf8' });
      // RSS du processus Node (PID 1) : la mesure du cgroup inclut aussi le cache disque de la base.
      const st = execFileSync('docker', ['exec', containerId, 'cat', '/proc/1/status'], { encoding: 'utf8' });
      const kb = Number(/VmRSS:\s+(\d+)/.exec(st)?.[1] ?? 0);
      return `${s.trim()} (cgroup, cache disque compris) ; processus Node : ${Math.round(kb / 1024)} Mio (RSS)`;
    }
    const status = readFileSync(`/proc/${server.pid}/status`, 'utf8');
    const kb = Number(/VmRSS:\s+(\d+)/.exec(status)?.[1] ?? 0);
    return `${Math.round(kb / 1024)} Mio (RSS)`;
  } catch {
    return 'n/d';
  }
}

// ─────────────────────── Mesures ───────────────────────
function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

async function timed(fn) {
  const t = performance.now();
  let ok = false;
  try {
    ok = await fn();
  } catch {
    ok = false;
  }
  return { ms: performance.now() - t, ok };
}

/** Boucle fermée : `connections` clients exécutent `op(clientIndex)` en continu pendant DURATION_MS. */
async function runLoad(name, connections, op) {
  const lat = [];
  let errors = 0;
  const end = Date.now() + DURATION_MS;
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: connections }, async (_, c) => {
      let n = 0;
      while (Date.now() < end) {
        const r = await timed(() => op(c, n++));
        lat.push(r.ms);
        if (!r.ok) errors++;
      }
    }),
  );
  const elapsed = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  const round = (x) => Math.round(x * 10) / 10;
  return {
    scenario: name,
    connections,
    requests: lat.length,
    rps: round(lat.length / elapsed),
    p50: round(percentile(lat, 50)),
    p95: round(percentile(lat, 95)),
    p99: round(percentile(lat, 99)),
    max: round(lat.at(-1) ?? 0),
    errors,
  };
}

// ─────────────────────── Parcours ───────────────────────
const cookies = [];
async function login(i) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ username: `load-${(i % USERS) + 1}`, password: PASSWORD }),
  });
  await res.arrayBuffer();
  if (!res.ok) return null;
  const set = res.headers.getSetCookie().find((c) => c.startsWith('fw_session=') || c.startsWith('__Host-fw_session='));
  return set ? set.split(';')[0] : null;
}

const call = async (c, method, path, body) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { ...HEADERS, cookie: cookies[c % cookies.length] },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    const k = `${method} ${path.split('?')[0].replace(/[0-9a-f-]{36}|\d{4}-\d{2}-\d{2}/g, ':x')} → ${res.status}`;
    failures.set(k, (failures.get(k) ?? 0) + 1);
    if (failures.get(k) === 1) log(`erreur ${k} : ${text.slice(0, 200)}`);
  }
  return res.ok;
};
/** Erreurs HTTP par route (premier message journalisé). */
const failures = new Map();

const TERMS = ['pomme', 'pain', 'lait', 'riz', 'poulet', 'yaourt', 'banane', 'fromage', 'pâtes', 'oeuf', 'Apfel', 'mela', 'chocolat'];
const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
const DAY_MS = 86_400_000;
const today = new Date().toISOString().slice(0, 10);
/** Jour de l'historique (0 = aujourd'hui), au format AAAA-MM-JJ. */
const dayISO = (daysAgo) => new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10);
let foodIds = [];
let exerciseIds = [];

function workoutBody(id, daysAgo = 0, status = 'active') {
  const started = new Date(Date.now() - daysAgo * DAY_MS - 3600_000);
  const sets = [];
  exerciseIds.slice(0, 4).forEach((ex, order) => {
    for (let s = 0; s < 3; s++) {
      sets.push({ id: randomUUID(), exercise_id: ex, exercise_order: order, set_index: s, reps: 10, weight_kg: 40 + s * 2.5 + (90 - daysAgo) * 0.1, done: true });
    }
  });
  return {
    id,
    name: 'Séance de charge',
    status,
    started_at: started.toISOString(),
    ended_at: status === 'done' ? new Date(started.getTime() + 3000_000).toISOString() : null,
    sets,
  };
}

/** Historique d'un compte par l'API : 6 aliments par jour (lots de 96), une séance terminée tous les 2 jours. */
async function seedHistory(c) {
  const entries = [];
  for (let d = 1; d <= HISTORY_DAYS; d++) {
    for (let k = 0; k < 6; k++) {
      entries.push({ date: dayISO(d), meal: MEALS[k % 4], quantity_g: 80 + ((d * 7 + k * 13) % 150), food_id: foodIds[(c + d + k) % foodIds.length], origin: 'search' });
    }
  }
  for (let i = 0; i < entries.length; i += 96) {
    if (!(await call(c, 'POST', '/api/diary/entries/batch', { entries: entries.slice(i, i + 96) }))) throw new Error('historique : journal refusé');
  }
  for (let d = 2; d <= HISTORY_DAYS; d += 2) {
    const id = randomUUID();
    if (!(await call(c, 'PUT', `/api/workouts/${id}`, workoutBody(id, d, 'done')))) throw new Error('historique : séance refusée');
  }
}

const ops = {
  connexion: async (c) => (await login(c)) !== null,
  dashboard: (c) => call(c, 'GET', `/api/dashboard?date=${today}`),
  recherche: (c, n) => call(c, 'GET', `/api/foods/search?q=${encodeURIComponent(TERMS[(c + n) % TERMS.length])}`),
  // Les écritures se répartissent sur l'historique (et non toutes sur aujourd'hui) pour ne pas gonfler artificiellement
  // le journal du jour lu par les autres parcours.
  journal: (c, n) =>
    call(c, 'POST', '/api/diary/entries', { date: dayISO((c * 31 + n) % Math.max(1, HISTORY_DAYS)), meal: MEALS[n % 4], quantity_g: 150, food_id: foodIds[n % foodIds.length], origin: 'search' }),
  seance: (c, n) => {
    const id = randomUUID();
    return call(c, 'PUT', `/api/workouts/${id}`, workoutBody(id, (c * 17 + n) % Math.max(1, HISTORY_DAYS), 'done'));
  },
  // Mélange d'une journée type : surtout des lectures (tableau de bord, journal, recherche), quelques écritures.
  mixte: (c, n) => {
    const r = (c * 7919 + n * 104729) % 100;
    if (r < 30) return ops.dashboard(c);
    if (r < 50) return call(c, 'GET', `/api/diary/${today}`);
    if (r < 70) return ops.recherche(c, n);
    if (r < 85) return ops.journal(c, n);
    if (r < 90) return ops.seance(c, n);
    return call(c, 'GET', '/api/workouts?limit=20');
  },
};

// ─────────────────────── Déroulé ───────────────────────
const results = [];
let exitCode = 0;
try {
  log(`mode ${opt.docker ? `Docker (${opt.image}, --cpus ${opt.cpus}, --memory ${opt.memory})` : 'Node local'} ; machine : ${cpus().length} cœurs, ${Math.round(totalmem() / 1024 ** 3)} Gio`);
  const startMs = await startServer();
  log(`serveur prêt en ${startMs} ms (migrations, import des aliments et exercices)`);

  // Comptes de test : créés directement dans la base (seconde connexion SQLite, mode WAL).
  mkdirSync(join(ROOT, 'load', 'results'), { recursive: true });
  const seed = execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', join(ROOT, 'load/seed-users.ts'), join(dataDir, 'fitwebapp.db'), String(USERS), PASSWORD], {
    cwd: join(ROOT, 'server'),
    env: { ...process.env, LEGAL_VERSION },
    encoding: 'utf8',
  });
  log(`comptes de test : ${seed.trim()}`);

  for (let i = 0; i < USERS; i++) {
    const c = await login(i);
    if (!c) throw new Error(`connexion impossible pour load-${i + 1}`);
    cookies.push(c);
  }
  log(`${cookies.length} sessions ouvertes`);

  // Données de référence : aliments (base suisse) et exercices.
  for (const term of TERMS) {
    const sr = await fetch(`${BASE}/api/foods/search?q=${encodeURIComponent(term)}`, { headers: { ...HEADERS, cookie: cookies[0] } });
    foodIds.push(...((await sr.json()).items ?? []).slice(0, 3).map((f) => f.id));
  }
  foodIds = [...new Set(foodIds)];
  const er = await fetch(`${BASE}/api/exercises?q=squat`, { headers: { ...HEADERS, cookie: cookies[0] } });
  exerciseIds = (await er.json()).map((e) => e.id).slice(0, 4);
  if (foodIds.length < 5 || exerciseIds.length < 4) throw new Error('aliments ou exercices introuvables');

  const th = Date.now();
  for (let i = 0; i < cookies.length; i += 10) await Promise.all(cookies.slice(i, i + 10).map((_, k) => seedHistory(i + k)));
  log(`historique créé en ${Math.round((Date.now() - th) / 1000)} s : ${HISTORY_DAYS} jours × ${cookies.length} comptes (${HISTORY_DAYS * 6 * cookies.length} aliments, ${Math.floor(HISTORY_DAYS / 2) * cookies.length} séances)`);

  for (const name of SCENARIOS) {
    const op = ops[name];
    if (!op) throw new Error(`parcours inconnu : ${name}`);
    for (const c of CONNECTIONS) {
      // scrypt est volontairement coûteux (2 calculs simultanés au plus) : la connexion est mesurée à faible concurrence.
      const conns = name === 'connexion' ? Math.min(c, 10) : c;
      if (name === 'connexion' && results.some((r) => r.scenario === name && r.connections === conns)) continue;
      const r = await runLoad(name, conns, op);
      results.push(r);
      log(`${name.padEnd(10)} C=${String(conns).padStart(3)}  ${String(r.rps).padStart(7)} req/s  p50 ${r.p50} ms  p95 ${r.p95} ms  p99 ${r.p99} ms  max ${r.max} ms  erreurs ${r.errors}/${r.requests}`);
    }
  }
  const memory = serverMemoryMb();
  log(`mémoire du serveur après les mesures : ${memory}`);

  // Tableau Markdown (copié dans docs/PERFORMANCE.md).
  const lines = ['| Parcours | Clients | Requêtes | Débit (req/s) | p50 (ms) | p95 (ms) | p99 (ms) | max (ms) | Erreurs |', '|---|---:|---:|---:|---:|---:|---:|---:|---:|'];
  for (const r of results) lines.push(`| ${r.scenario} | ${r.connections} | ${r.requests} | ${r.rps} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.max} | ${r.errors} |`);
  console.log(lines.join('\n'));

  const report = {
    date: new Date().toISOString(),
    mode: opt.docker ? { docker: true, image: opt.image, cpus: opt.cpus, memory: opt.memory } : { docker: false, node: process.version },
    machine: { cores: cpus().length, model: cpus()[0]?.model, memoryGiB: Math.round(totalmem() / 1024 ** 3) },
    durationS: DURATION_MS / 1000,
    users: USERS,
    historyDays: HISTORY_DAYS,
    serverMemory: memory,
    results,
  };
  const out = opt.json ?? join(ROOT, 'load', 'results', `charge-${report.date.replace(/[:.]/g, '-')}.json`);
  writeFileSync(out, JSON.stringify(report, null, 2));
  log(`résultats : ${out}`);

  if (opt.smoke) {
    const bad = results.filter((r) => r.errors > 0 || r.p95 > 2000);
    if (bad.length) {
      log('ÉCHEC du test de fumée :', JSON.stringify(bad));
      exitCode = 1;
    } else {
      log('test de fumée réussi (aucune erreur, p95 < 2 s)');
    }
  }
} catch (err) {
  log('ÉCHEC :', err instanceof Error ? err.message : String(err));
  exitCode = 1;
} finally {
  stopServer();
}
process.exit(exitCode);
