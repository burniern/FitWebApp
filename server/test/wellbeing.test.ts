/**
 * Phase 21 : bien-être (une valeur par jour et par mesure), tension artérielle (plusieurs mesures par jour),
 * réglages, bornes physiologiques, rapport imprimable, suppression du compte.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { BloodPressureEntry, HealthReport, WellbeingDay } from '../../shared/types';
import { all, get } from '../src/db/index';
import { request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';

let ctx: TestContext;
let A: ReturnType<typeof request>;

beforeEach(async () => {
  ctx = await makeApp();
  A = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice', reauth: true }));
});
afterEach(async () => {
  await ctx.app.close();
});

describe('réglages du bien-être', () => {
  it('valeurs par défaut : suivi activé, tension et pouls désactivés, carte Aujourd’hui masquée', async () => {
    expect((await A('GET', '/api/wellbeing/settings')).json()).toEqual({ enabled: true, vitals_enabled: false, today_card: false });
    const put = await A('PUT', '/api/wellbeing/settings', { enabled: false, vitals_enabled: true, today_card: true });
    expect(put.json()).toEqual({ enabled: false, vitals_enabled: true, today_card: true });
    expect((await A('GET', '/api/wellbeing/settings')).json()).toEqual({ enabled: false, vitals_enabled: true, today_card: true });
  });

  it('schéma strict : champ inconnu ou user_id refusé', async () => {
    const res = await A('PUT', '/api/wellbeing/settings', { enabled: true, vitals_enabled: true, today_card: true, user_id: 2 });
    expect(res.statusCode).toBe(400);
  });
});

describe('journées de bien-être', () => {
  it('une valeur par jour et par mesure : les mesures se complètent, null efface, journée vide supprimée', async () => {
    let r = await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', sleep_min: 450, sleep_quality: 4 });
    expect(r.statusCode, r.body).toBe(200);
    r = await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', steps: 8200, energy: 3, mood: 5, resting_hr: 58 });
    expect(r.json<WellbeingDay>()).toEqual({ date: '2026-11-30', sleep_min: 450, sleep_quality: 4, steps: 8200, energy: 3, mood: 5, resting_hr: 58 });
    // Nouvelle saisie de la même mesure : remplace (une seule valeur par jour).
    r = await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', steps: 9000 });
    expect(r.json<WellbeingDay>().steps).toBe(9000);
    expect(all(ctx.db, 'SELECT * FROM wellbeing_days')).toHaveLength(1);
    // Tout effacer : la journée disparaît.
    r = await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', sleep_min: null, sleep_quality: null, steps: null, energy: null, mood: null, resting_hr: null });
    expect(r.statusCode).toBe(200);
    expect(r.body).toBe('null');
    expect((await A('GET', '/api/wellbeing?from=2026-11-01&to=2026-12-01')).json()).toEqual([]);
  });

  it('bornes physiologiques et échelles de 1 à 5', async () => {
    const bad = [
      { sleep_min: 1441 },
      { sleep_min: -1 },
      { sleep_quality: 0 },
      { energy: 6 },
      { mood: 2.5 },
      { steps: 150_001 },
      { resting_hr: 24 },
      { resting_hr: 221 },
      { steps: '1000' },
    ];
    for (const b of bad) expect((await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', ...b })).statusCode, JSON.stringify(b)).toBe(400);
    expect((await A('PUT', '/api/wellbeing/day', { date: '2026-11-30' })).statusCode).toBe(400);
    // Date dans le futur (au-delà de demain) refusée.
    expect((await A('PUT', '/api/wellbeing/day', { date: '2026-12-05', steps: 1 })).statusCode).toBe(400);
  });

  it('liste filtrée par période (366 jours au plus)', async () => {
    await A('PUT', '/api/wellbeing/day', { date: '2026-10-01', steps: 1000 });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-20', steps: 2000 });
    const list = (await A('GET', '/api/wellbeing?from=2026-11-01&to=2026-12-01')).json<WellbeingDay[]>();
    expect(list.map((d) => d.steps)).toEqual([2000]);
    expect((await A('GET', '/api/wellbeing?from=2025-01-01&to=2026-12-01')).statusCode).toBe(400);
    // Par défaut : 30 derniers jours.
    expect((await A('GET', '/api/wellbeing')).json<WellbeingDay[]>()).toHaveLength(1);
  });
});

describe('tension artérielle', () => {
  it('plusieurs mesures par jour, jour local, suppression', async () => {
    const m1 = await A('POST', '/api/blood-pressure', { measured_at: '2026-11-30T06:30:00Z', systolic: 125, diastolic: 82, pulse: 64 });
    expect(m1.statusCode, m1.body).toBe(201);
    const m2 = await A('POST', '/api/blood-pressure', { measured_at: '2026-11-30T19:45:30Z', systolic: 131, diastolic: 85, note: 'Après le repas' });
    expect(m2.statusCode).toBe(201);
    // 23:30 UTC = 00:30 le lendemain à Zurich.
    const m3 = await A('POST', '/api/blood-pressure', { measured_at: '2026-11-30T23:30:00Z', systolic: 118, diastolic: 76 });
    expect(m3.json<BloodPressureEntry>()).toMatchObject({ date: '2026-12-01', measured_at: '2026-11-30T23:30:00.000Z' });
    const list = (await A('GET', '/api/blood-pressure?from=2026-11-30&to=2026-11-30')).json<BloodPressureEntry[]>();
    expect(list.map((x) => [x.systolic, x.diastolic, x.pulse])).toEqual([
      [125, 82, 64],
      [131, 85, null],
    ]);
    expect(list[1]!.measured_at).toBe('2026-11-30T19:45:00.000Z');
    expect((await A('DELETE', `/api/blood-pressure/${list[0]!.id}`)).statusCode).toBe(204);
    expect((await A('DELETE', `/api/blood-pressure/${list[0]!.id}`)).statusCode).toBe(404);
  });

  it('bornes : diastolique < systolique, valeurs plausibles, pas dans le futur, note sans balise', async () => {
    const base = { measured_at: '2026-11-30T06:30:00Z', systolic: 120, diastolic: 80 };
    const bad = [
      { systolic: 59 },
      { systolic: 261 },
      { diastolic: 29 },
      { diastolic: 161 },
      { systolic: 100, diastolic: 100 },
      { pulse: 300 },
      { measured_at: '2026-12-02T10:00:00Z' },
      { measured_at: 'hier' },
      { note: '<script>' },
      { user_id: 1 },
    ];
    for (const b of bad) expect((await A('POST', '/api/blood-pressure', { ...base, ...b })).statusCode, JSON.stringify(b)).toBe(400);
  });
});

describe('rapport pour le médecin ou le coach', () => {
  it('agrège la période et les sections demandées seulement', async () => {
    await A('POST', '/api/weights', { date: '2026-11-01', weight_kg: 80 });
    await A('POST', '/api/weights', { date: '2026-11-29', weight_kg: 78.4 });
    await A('POST', '/api/weights', { date: '2026-10-01', weight_kg: 90 }); // hors période
    await A('POST', '/api/measurements', { date: '2026-11-02', waist_cm: 90 });
    await A('POST', '/api/measurements', { date: '2026-11-28', waist_cm: 87 });
    await A('POST', '/api/diary/entries', { date: '2026-11-20', meal: 'lunch', quantity_g: 200, name: 'Riz', per100: { kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3 }, origin: 'manual' });
    await A('POST', '/api/diary/water', { date: '2026-11-20', ml: 1500 });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-20', sleep_min: 420, mood: 4, steps: 6000, resting_hr: 60 });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-21', sleep_min: 480, mood: 2, steps: 10000 });
    await A('POST', '/api/blood-pressure', { measured_at: '2026-11-20T07:00:00Z', systolic: 120, diastolic: 80 });
    await A('POST', '/api/blood-pressure', { measured_at: '2026-11-21T07:00:00Z', systolic: 130, diastolic: 84 });
    const res = await A('GET', '/api/report?from=2026-11-01&to=2026-11-30&sections=weight,measurements,nutrition,wellbeing,vitals');
    expect(res.statusCode, res.body).toBe(200);
    const r = res.json<HealthReport>();
    expect(r.sections).toEqual(['weight', 'measurements', 'nutrition', 'wellbeing', 'vitals']);
    expect(r.weight).toMatchObject({ first: 80, last: 78.4, change_kg: -1.6, stat: { count: 2, min: 78.4, max: 80 } });
    expect(r.measurements?.first?.waist_cm).toBe(90);
    expect(r.measurements?.last?.waist_cm).toBe(87);
    expect(r.nutrition).toMatchObject({ days_logged: 1, kcal: { avg: 260 }, water_ml: { avg: 1500 } });
    expect(r.wellbeing).toMatchObject({ days: 2, sleep_min: { avg: 450 }, steps: { avg: 8000, min: 6000, max: 10000 }, mood: { avg: 3 } });
    expect(r.vitals).toMatchObject({ systolic: { avg: 125, min: 120, max: 130 }, diastolic: { avg: 82 }, resting_hr: { avg: 60, count: 1 } });
    expect(r.vitals?.readings).toHaveLength(2);
    expect(r.training).toBeUndefined();
    expect(r.cardio).toBeUndefined();
  });

  it('paramètres validés : section inconnue, période trop longue ou inversée', async () => {
    expect((await A('GET', '/api/report?from=2026-11-01&to=2026-11-30&sections=dossier')).statusCode).toBe(400);
    expect((await A('GET', '/api/report?from=2026-11-01&to=2026-11-30&sections=')).statusCode).toBe(400);
    expect((await A('GET', '/api/report?from=2024-01-01&to=2026-11-30&sections=weight')).statusCode).toBe(400);
    expect((await A('GET', '/api/report?from=2026-12-01&to=2026-11-30&sections=weight')).statusCode).toBe(400);
  });
});

describe('suppression du compte et super admin', () => {
  it('la suppression du compte efface bien-être, tension, réglages et jetons (cascade)', async () => {
    await A('PUT', '/api/wellbeing/settings', { enabled: true, vitals_enabled: true, today_card: true });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', steps: 100 });
    await A('POST', '/api/blood-pressure', { measured_at: '2026-11-30T06:30:00Z', systolic: 120, diastolic: 80 });
    await A('POST', '/api/shortcut-tokens', { name: 'iPhone', scopes: ['water:write'], expires_days: 30 });
    const uid = userIdByName(ctx.db, 'alice');
    expect((await A('DELETE', '/api/account')).statusCode).toBe(204);
    for (const t of ['wellbeing_days', 'wellbeing_settings', 'blood_pressure', 'shortcut_tokens']) {
      expect(get(ctx.db, `SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`, uid), t).toEqual({ n: 0 });
    }
  });

  it('le super admin n’a aucune route vers les données de santé d’un autre compte', async () => {
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-30', steps: 7777, mood: 1 });
    await A('POST', '/api/blood-pressure', { measured_at: '2026-11-30T06:30:00Z', systolic: 177, diastolic: 99 });
    const sa = request(ctx.app, await createUserWithSession(ctx.app, { username: 'chef', role: 'superadmin', reauth: true }));
    // 2FA obligatoire des comptes d'administration : une passkey suffit.
    ctx.db
      .prepare(`INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('cle-chef', ?, x'00', 'Clé', ?)`)
      .run(userIdByName(ctx.db, 'chef'), '2026-12-01');
    // Ses propres vues sont vides ; aucune réponse d'administration ne contient les valeurs de A.
    expect((await sa('GET', '/api/wellbeing?from=2026-11-01&to=2026-12-01')).json()).toEqual([]);
    expect((await sa('GET', '/api/blood-pressure?from=2026-11-01&to=2026-12-01')).json()).toEqual([]);
    const uid = userIdByName(ctx.db, 'alice');
    for (const url of ['/api/superadmin/stats', '/api/superadmin/users', '/api/admin/users', `/api/admin/audit?user_id=${uid}`]) {
      const res = await sa('GET', url);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, url).not.toContain('7777');
      expect(res.body, url).not.toContain('177');
    }
  });
});
