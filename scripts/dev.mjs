// Lance le backend (tsx watch) et le frontend (vite) en parallèle pour le développement.
import { spawn } from 'node:child_process';
const procs = [
  spawn('npm', ['run', 'dev', '--prefix', 'server'], { stdio: 'inherit', env: { ...process.env, APP_PASSWORD: process.env.APP_PASSWORD ?? 'dev', DATA_DIR: process.env.DATA_DIR ?? './data' } }),
  spawn('npm', ['run', 'dev', '--prefix', 'web'], { stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill('SIGTERM'));
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
