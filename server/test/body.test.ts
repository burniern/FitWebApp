import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, Measurement, WeightEntry } from '../../shared/types';
import { all } from '../src/db/index';
import { createUserWithSession, makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

async function setup(): Promise<string> {
  ctx = await makeApp(); // aujourd'hui : 2026-12-01 (Europe/Zurich)
  return createUserWithSession(ctx.app);
}

function req(cookie: string, method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object) {
  return ctx.app.inject({ method, url, cookies: { fw_session: cookie }, ...(payload === undefined ? {} : { payload }) });
}

describe('authentification', () => {
  it('401 sans session', async () => {
    ctx = await makeApp();
    for (const [method, url] of [
      ['GET', '/api/weights'],
      ['POST', '/api/weights'],
      ['DELETE', '/api/weights/1'],
      ['GET', '/api/measurements'],
      ['POST', '/api/measurements'],
      ['DELETE', '/api/measurements/1'],
    ] as const) {
      const res = await ctx.app.inject({ method, url });
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(res.json<ApiError>().error.code).toBe('UNAUTHORIZED');
    }
  });
});

describe('pesées', () => {
  it('création, upsert par date, tri croissant, filtre from/to', async () => {
    const c = await setup();
    const a = await req(c, 'POST', '/api/weights', { date: '2026-11-20', weight_kg: 81.4, note: '  après vacances ' });
    expect(a.statusCode).toBe(200);
    const created = a.json<WeightEntry>();
    expect(created).toEqual({ id: expect.any(Number), date: '2026-11-20', weight_kg: 81.4, note: 'après vacances' });

    await req(c, 'POST', '/api/weights', { date: '2026-11-25', weight_kg: 80.9 });
    await req(c, 'POST', '/api/weights', { date: '2026-11-10', weight_kg: 82 });

    const up = await req(c, 'POST', '/api/weights', { date: '2026-11-20', weight_kg: 81.2, note: null });
    expect(up.json<WeightEntry>()).toEqual({ id: created.id, date: '2026-11-20', weight_kg: 81.2, note: null });

    const list = (await req(c, 'GET', '/api/weights')).json<WeightEntry[]>();
    expect(list.map((w) => [w.date, w.weight_kg])).toEqual([
      ['2026-11-10', 82],
      ['2026-11-20', 81.2],
      ['2026-11-25', 80.9],
    ]);

    const filtered = (await req(c, 'GET', '/api/weights?from=2026-11-15&to=2026-11-24')).json<WeightEntry[]>();
    expect(filtered.map((w) => w.date)).toEqual(['2026-11-20']);
    expect((await req(c, 'GET', '/api/weights?from=2026-11-21')).json<WeightEntry[]>()).toHaveLength(1);
  });

  it('paramètres de période invalides → 400', async () => {
    const c = await setup();
    for (const q of ['from=hier', 'to=2026-13-01', 'from=2026-12-01&to=2026-11-01']) {
      const res = await req(c, 'GET', `/api/weights?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
  });

  it.each<[string, Record<string, unknown>]>([
    ['poids < 30', { date: '2026-11-01', weight_kg: 29.9 }],
    ['poids > 300', { date: '2026-11-01', weight_kg: 300.1 }],
    ['poids manquant', { date: '2026-11-01' }],
    ['date invalide', { date: '2026-02-30', weight_kg: 80 }],
    ['date future', { date: '2026-12-02', weight_kg: 80 }],
    ['note trop longue', { date: '2026-11-01', weight_kg: 80, note: 'x'.repeat(201) }],
  ])('validation 400 : %s', async (_label, payload) => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/weights', payload);
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    expect(all(ctx.db, 'SELECT * FROM weights')).toEqual([]);
  });

  it('note de 200 caractères acceptée', async () => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/weights', { date: '2026-12-01', weight_kg: 80, note: 'é'.repeat(200) });
    expect(res.statusCode).toBe(200);
  });

  it('suppression : 204 puis 404', async () => {
    const c = await setup();
    const { id } = (await req(c, 'POST', '/api/weights', { date: '2026-11-01', weight_kg: 80 })).json<WeightEntry>();
    const del = await req(c, 'DELETE', `/api/weights/${id}`);
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    const again = await req(c, 'DELETE', `/api/weights/${id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json<ApiError>().error).toEqual({ code: 'NOT_FOUND', message: 'Pesée introuvable.', key: 'weight_not_found' });
    expect((await req(c, 'DELETE', '/api/weights/abc')).statusCode).toBe(400);
  });
});

describe('mensurations', () => {
  it('création (valeurs absentes → null), upsert par date (remplacement), tri croissant', async () => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/measurements', { date: '2026-11-20', waist_cm: 85.5, body_fat_pct: 18 });
    expect(res.statusCode).toBe(200);
    const m = res.json<Measurement>();
    expect(m).toEqual({
      id: expect.any(Number),
      date: '2026-11-20',
      waist_cm: 85.5,
      hips_cm: null,
      chest_cm: null,
      arm_cm: null,
      thigh_cm: null,
      neck_cm: null,
      body_fat_pct: 18,
    });

    await req(c, 'POST', '/api/measurements', { date: '2026-11-01', arm_cm: 36 });
    const up = await req(c, 'POST', '/api/measurements', {
      date: '2026-11-20',
      waist_cm: 84,
      hips_cm: 98,
      chest_cm: null,
      arm_cm: null,
      thigh_cm: null,
      neck_cm: 39,
      body_fat_pct: null,
    });
    expect(up.json<Measurement>()).toEqual({
      id: m.id,
      date: '2026-11-20',
      waist_cm: 84,
      hips_cm: 98,
      chest_cm: null,
      arm_cm: null,
      thigh_cm: null,
      neck_cm: 39,
      body_fat_pct: null,
    });

    const list = (await req(c, 'GET', '/api/measurements')).json<Measurement[]>();
    expect(list.map((x) => x.date)).toEqual(['2026-11-01', '2026-11-20']);
    expect((await req(c, 'GET', '/api/measurements?to=2026-11-10')).json<Measurement[]>()).toHaveLength(1);
  });

  it.each<[string, Record<string, unknown>]>([
    ['aucune valeur', { date: '2026-11-01' }],
    ['toutes nulles', { date: '2026-11-01', waist_cm: null, body_fat_pct: null }],
    ['tour < 10 cm', { date: '2026-11-01', neck_cm: 9 }],
    ['tour > 300 cm', { date: '2026-11-01', waist_cm: 301 }],
    ['masse grasse < 2 %', { date: '2026-11-01', body_fat_pct: 1 }],
    ['masse grasse > 70 %', { date: '2026-11-01', body_fat_pct: 71 }],
    ['date invalide', { date: '2026-11-31', waist_cm: 80 }],
    ['date future', { date: '2027-01-01', waist_cm: 80 }],
  ])('validation 400 : %s', async (_label, payload) => {
    const c = await setup();
    const res = await req(c, 'POST', '/api/measurements', payload);
    expect(res.statusCode).toBe(400);
    expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    expect(all(ctx.db, 'SELECT * FROM measurements')).toEqual([]);
  });

  it('suppression : 204 puis 404', async () => {
    const c = await setup();
    const { id } = (await req(c, 'POST', '/api/measurements', { date: '2026-11-01', waist_cm: 80 })).json<Measurement>();
    expect((await req(c, 'DELETE', `/api/measurements/${id}`)).statusCode).toBe(204);
    const again = await req(c, 'DELETE', `/api/measurements/${id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json<ApiError>().error.code).toBe('NOT_FOUND');
  });
});
