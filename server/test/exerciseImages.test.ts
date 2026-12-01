import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Exercise, ExerciseSummary, HealthResponse } from '../../shared/types';
import { openDb, run } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { ExerciseImageDownloader } from '../src/services/exerciseImages';
import { mockFetch } from './fixtures';
import { makeConfig, makeApp, type TestContext } from './helpers';
import { makeTrainingApp, type TrainingContext } from './training.helpers';

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 7)]);

function smallDb() {
  const db = openDb(':memory:');
  migrate(db);
  for (const id of ['Ex_A', 'Ex_B', 'Ex_C']) {
    run(
      db,
      `INSERT INTO exercises (id, name_en, images, custom) VALUES (?, ?, ?, 0)`,
      id,
      id,
      JSON.stringify([`${id}/0.jpg`, `${id}/1.jpg`]),
    );
  }
  // les exercices perso n'ont pas d'images à télécharger
  run(db, `INSERT INTO exercises (id, user_id, name_en, images, custom) VALUES ('custom-x', 1, 'x', '["custom-x/0.jpg"]', 1)`);
  return db;
}

const noSleep = async () => {};

describe('téléchargement des images d’exercices', () => {
  it('télécharge les images manquantes (écriture atomique), ignore celles présentes, état exposé', async () => {
    const db = smallDb();
    const { dataDir } = makeConfig();
    mkdirSync(join(dataDir, 'exercises', 'Ex_A'), { recursive: true });
    writeFileSync(join(dataDir, 'exercises', 'Ex_A', '0.jpg'), JPEG);

    let inFlight = 0;
    let maxInFlight = 0;
    const { fetch, calls } = mockFetch(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return new Response(JPEG, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
    const dl = new ExerciseImageDownloader({ db, dataDir, baseUrl: 'https://img.test/base', fetch, concurrency: 2, sleep: noSleep });
    expect(dl.state()).toEqual({ total: 0, downloaded: 0, status: 'idle' });
    const p = dl.start();
    expect(dl.start()).toBe(p); // une seule exécution
    expect(dl.state().status).toBe('running');
    const final = await p;

    expect(final).toEqual({ total: 6, downloaded: 6, status: 'done' });
    expect(calls).toHaveLength(5);
    expect(calls.map((c) => c.url)).toContain('https://img.test/base/Ex_B/1.jpg');
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(readFileSync(join(dataDir, 'exercises', 'Ex_C', '1.jpg')).equals(JPEG)).toBe(true);
    expect(readdirSync(join(dataDir, 'exercises', 'Ex_B')).sort()).toEqual(['0.jpg', '1.jpg']); // aucun .tmp restant
    expect(existsSync(join(dataDir, 'exercises', 'custom-x'))).toBe(false);

    // redémarrage : plus rien à télécharger
    const again = new ExerciseImageDownloader({ db, dataDir, baseUrl: 'https://img.test/base/', fetch, sleep: noSleep });
    expect(await again.start()).toEqual({ total: 6, downloaded: 6, status: 'done' });
    expect(calls).toHaveLength(5);
  });

  it('3 tentatives avec attente croissante en cas d’erreur passagère ; 404 et contenu non JPEG non réessayés', async () => {
    const db = smallDb();
    const { dataDir } = makeConfig();
    const attempts = new Map<string, number>();
    const { fetch } = mockFetch((url) => {
      const n = (attempts.get(url) ?? 0) + 1;
      attempts.set(url, n);
      if (url.endsWith('Ex_A/0.jpg')) return n < 3 ? new Response('busy', { status: 503 }) : new Response(JPEG);
      if (url.endsWith('Ex_A/1.jpg')) return new Response('absent', { status: 404 });
      if (url.endsWith('Ex_B/0.jpg')) return new Response('<html>erreur</html>', { status: 200 });
      return new Response(JPEG);
    });
    const sleeps: number[] = [];
    const dl = new ExerciseImageDownloader({
      db,
      dataDir,
      baseUrl: 'https://img.test/',
      fetch,
      concurrency: 1,
      retryDelayMs: 100,
      sleep: async (ms) => void sleeps.push(ms),
    });
    const final = await dl.start();
    expect(attempts.get('https://img.test/Ex_A/0.jpg')).toBe(3);
    expect(attempts.get('https://img.test/Ex_A/1.jpg')).toBe(1);
    expect(attempts.get('https://img.test/Ex_B/0.jpg')).toBe(1);
    expect(sleeps).toEqual([100, 200]);
    // images indisponibles à la source : pas une panne réseau → terminé
    expect(final).toEqual({ total: 6, downloaded: 4, status: 'done' });
    expect(existsSync(join(dataDir, 'exercises', 'Ex_B', '0.jpg'))).toBe(false);
  });

  it('réseau indisponible : abandon après N échecs consécutifs, reprise au démarrage suivant', async () => {
    const db = smallDb();
    const { dataDir } = makeConfig();
    const down = mockFetch(() => {
      throw new TypeError('fetch failed');
    });
    const dl = new ExerciseImageDownloader({
      db,
      dataDir,
      baseUrl: 'https://img.test/',
      fetch: down.fetch,
      concurrency: 1,
      maxConsecutiveFailures: 2,
      sleep: noSleep,
    });
    expect(await dl.start()).toEqual({ total: 6, downloaded: 0, status: 'error' });
    expect(down.calls).toHaveLength(6); // 2 images × 3 tentatives, puis arrêt

    const up = mockFetch(() => new Response(JPEG));
    const next = new ExerciseImageDownloader({ db, dataDir, baseUrl: 'https://img.test/', fetch: up.fetch, sleep: noSleep });
    expect(await next.start()).toEqual({ total: 6, downloaded: 6, status: 'done' });
  });

  it('arrêt demandé : téléchargements interrompus sans erreur', async () => {
    const db = smallDb();
    const { dataDir } = makeConfig();
    let dl: ExerciseImageDownloader | null = null;
    const { fetch } = mockFetch(() => {
      dl!.stop();
      return new Response(JPEG);
    });
    dl = new ExerciseImageDownloader({ db, dataDir, baseUrl: 'https://img.test/', fetch, concurrency: 1, sleep: noSleep });
    const final = await dl.start();
    expect(final.status).toBe('idle');
    expect(final.downloaded).toBeLessThan(6);
  });
});

describe('images dans l’API', () => {
  let ctx: TestContext | TrainingContext;
  afterEach(async () => {
    await ctx.app.close();
  });

  it('/api/health expose l’état du téléchargement', async () => {
    const state = { total: 1746, downloaded: 12, status: 'running' as const };
    ctx = await makeApp({}, { exerciseImages: { state: () => state } });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json<HealthResponse>().exerciseImages).toEqual(state);
  });

  it('URLs /media/exercises/… uniquement pour les fichiers présents, servies avec la session', async () => {
    const t = await makeTrainingApp();
    ctx = t;
    const id = 'Barbell_Squat';
    const before = await t.api('GET', `/api/exercises/${id}`);
    expect(before.json<Exercise>().images).toEqual([]);

    mkdirSync(join(t.config.dataDir, 'exercises', id), { recursive: true });
    writeFileSync(join(t.config.dataDir, 'exercises', id, '0.jpg'), JPEG);
    const after = await t.api('GET', `/api/exercises/${id}`);
    expect(after.json<Exercise>().images).toEqual([`/media/exercises/${id}/0.jpg`]);
    const list = await t.api('GET', '/api/exercises?q=squat%20barre&limit=5');
    expect(list.json<ExerciseSummary[]>().find((e) => e.id === id)?.images).toEqual([`/media/exercises/${id}/0.jpg`]);

    const img = await t.api('GET', `/media/exercises/${id}/0.jpg`);
    expect(img.statusCode).toBe(200);
    expect(img.rawPayload.equals(JPEG)).toBe(true);
    const anon = await t.app.inject({ method: 'GET', url: `/media/exercises/${id}/0.jpg` });
    expect(anon.statusCode).toBe(401);
  });
});
