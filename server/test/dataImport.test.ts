/**
 * Phase 21 : export CSV par domaine et import CSV / JSON / MyFitnessPal (docs/DONNEES.md).
 * Aperçu, doublons, erreurs par ligne, transaction, limites, séparateurs et décimales, injection de formules.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DiaryEntry, HealthReport, ImportPreview, ImportResult, WellbeingDay, WorkoutSummary } from '../../shared/types';
import { all, get } from '../src/db/index';
import { neutralizeFormula, parseCsv, toCsv } from '../src/services/csv';
import { request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';
import { makeTrainingApp, SQUAT, workoutBody } from './training.helpers';

let ctx: TestContext;
let A: ReturnType<typeof request>;
let uid: number;

beforeEach(async () => {
  ctx = await makeApp();
  A = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice', reauth: true }));
  uid = userIdByName(ctx.db, 'alice');
});
afterEach(async () => {
  await ctx.app.close();
});

const preview = async (body: object) => {
  const res = await A('POST', '/api/data/import/preview', body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ImportPreview>();
};
const commit = async (body: object) => {
  const res = await A('POST', '/api/data/import', body);
  expect(res.statusCode, res.body).toBe(200);
  return res.json<ImportResult>();
};

describe('CSV : lecture et écriture', () => {
  it('séparateur détecté, guillemets, BOM, CRLF, lignes vides', () => {
    const p = parseCsv('﻿date;note\r\n2026-11-01;"a;b ""c"""\r\n\r\n2026-11-02;"sur\ndeux lignes"\r\n');
    expect(p.separator).toBe(';');
    expect(p.rows.map((r) => [r.line, r.cells])).toEqual([
      [1, ['date', 'note']],
      [2, ['2026-11-01', 'a;b "c"']],
      [4, ['2026-11-02', 'sur\ndeux lignes']],
    ]);
    expect(parseCsv('a,b\n1,2').separator).toBe(',');
    expect(parseCsv('a\tb\n1\t2').separator).toBe('\t');
  });

  it('limites : lignes, longueur, guillemet non fermé', () => {
    expect(() => parseCsv('a\n'.repeat(30), { maxLines: 10 })).toThrow(/too_many_lines/);
    expect(() => parseCsv(`a\n${'x'.repeat(20_000)}`)).toThrow(/line_too_long/);
    expect(() => parseCsv('a;b\n"ouvert;1')).toThrow(/unterminated_quote/);
  });

  it('injection de formules neutralisée à l’écriture (= + - @ tabulation)', () => {
    for (const s of ['=1+1', '+cmd', '-2+3', '@SUM(A1)', '\t=1', '=HYPERLINK("http://x","y")']) expect(neutralizeFormula(s).startsWith("'")).toBe(true);
    expect(neutralizeFormula('Pomme')).toBe('Pomme');
    const csv = toCsv(['name', 'kcal'], [['=cmd|\' /C calc\'!A0', -5], ['Riz; complet', 1.5]], { separator: ';', decimal: ',' });
    expect(csv).toBe("﻿name;kcal\r\n'=cmd|' /C calc'!A0;-5\r\n\"Riz; complet\";1,5\r\n");
  });
});

describe('export CSV par domaine', () => {
  it('réauthentification exigée, en-têtes stables, séparateur et décimales, formules neutralisées', async () => {
    const B = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    expect((await B('GET', '/api/data/export?domain=weights')).statusCode).toBe(403);
    await A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 72.5, note: '=HYPERLINK("http://evil","clic")' });
    let res = await A('GET', '/api/data/export?domain=weights');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/fitwebapp-weights-2026-12-01\.csv/);
    expect(res.body).toBe('﻿date;weight_kg;note\r\n2026-11-30;72,5;"\'=HYPERLINK(""http://evil"",""clic"")"\r\n');
    res = await A('GET', '/api/data/export?domain=weights&sep=comma');
    expect(res.body.split('\r\n')[1]).toBe('2026-11-30,72.5,"\'=HYPERLINK(""http://evil"",""clic"")"');
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'account_exported'")).toHaveLength(2);
  });

  it('tous les domaines, filtrés par période', async () => {
    await A('POST', '/api/diary/entries', { date: '2026-11-20', meal: 'lunch', quantity_g: 150, name: '@Riz', per100: { kcal: 130, protein_g: 2.7, carbs_g: 28, fat_g: 0.3 }, origin: 'manual' });
    await A('POST', '/api/diary/water', { date: '2026-11-20', ml: 750 });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-20', sleep_min: 420, steps: 5000 });
    await A('POST', '/api/blood-pressure', { measured_at: '2026-11-20T07:00:00Z', systolic: 121, diastolic: 79 });
    await A('POST', '/api/measurements', { date: '2026-11-20', waist_cm: 80.5 });
    const diary = (await A('GET', '/api/data/export?domain=diary&from=2026-11-01&to=2026-11-30')).body.split('\r\n');
    expect(diary[0]).toBe('﻿date;meal;name;quantity_g;kcal;protein_g;carbs_g;fat_g;fiber_g;sugars_g;sat_fat_g;salt_g;origin;water_ml');
    expect(diary[1]).toMatch(/^2026-11-20;lunch;'@Riz;150;195;4,05;42;0,45;;;;;manual;$/);
    expect(diary[2]).toBe('2026-11-20;water;;;;;;;;;;;;750');
    expect((await A('GET', '/api/data/export?domain=wellbeing')).body).toContain('2026-11-20;420;;5000;;;');
    expect((await A('GET', '/api/data/export?domain=blood_pressure')).body).toContain('2026-11-20T07:00:00.000Z;2026-11-20;121;79;;');
    expect((await A('GET', '/api/data/export?domain=measurements')).body).toContain('2026-11-20;80,5;');
    expect((await A('GET', '/api/data/export?domain=diary&from=2026-11-21&to=2026-11-30')).body.trim().split('\r\n')).toHaveLength(1);
    expect((await A('GET', '/api/data/export?domain=workouts')).statusCode).toBe(200);
    expect((await A('GET', '/api/data/export?domain=cardio')).statusCode).toBe(200);
    expect((await A('GET', '/api/data/export?domain=users')).statusCode).toBe(400);
  });
});

describe('import CSV FitWebApp', () => {
  it('poids : aperçu (nouveaux, doublons, erreurs par ligne) puis import en une transaction', async () => {
    await A('POST', '/api/weights', { date: '2026-11-02', weight_kg: 80 });
    const content = [
      'Date;Poids',
      '2026-11-01;80,4',
      '02.11.2026;79,9', // doublon en base
      '2026-11-03;abc',
      '2026-11-04;500',
      '2026-12-31;70', // futur
      '2026-11-05;79.5',
      '2026-11-05;79.6', // doublon dans le fichier
    ].join('\n');
    const p = await preview({ source: 'csv', kind: 'weights', content });
    expect(p.separator).toBe(';');
    expect(p.counts).toEqual([{ kind: 'weights', rows: 4, new: 2, duplicates: 2 }]);
    expect(p.error_count).toBe(3);
    expect(p.errors.map((e) => [e.line, e.key])).toEqual([
      [4, 'number'],
      [5, 'range'],
      [6, 'future'],
    ]);
    expect(p.errors[1]).toMatchObject({ params: { field: 'weight_kg', min: 30, max: 300 }, message: 'weight_kg : valeur hors limites (30 à 300).' });
    expect(p.sample.filter((s) => s.duplicate).map((s) => s.line)).toEqual([3, 8]);
    // L'aperçu n'écrit rien.
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights WHERE user_id = ?', uid)).toEqual({ n: 1 });
    const r = await commit({ source: 'csv', kind: 'weights', content });
    expect(r).toMatchObject({ imported: 2, replaced: 0, skipped: 2, errors: 3 });
    expect(all(ctx.db, 'SELECT date, weight_kg FROM weights WHERE user_id = ? ORDER BY date', uid)).toEqual([
      { date: '2026-11-01', weight_kg: 80.4 },
      { date: '2026-11-02', weight_kg: 80 },
      { date: '2026-11-05', weight_kg: 79.5 },
    ]);
    // Mode « remplacer » : la valeur existante est remplacée ; ré-import sans doublon nouveau.
    const r2 = await commit({ source: 'csv', kind: 'weights', content, mode: 'replace' });
    expect(r2).toMatchObject({ imported: 0, replaced: 3 });
    expect(get(ctx.db, "SELECT weight_kg FROM weights WHERE user_id = ? AND date = '2026-11-02'", uid)).toEqual({ weight_kg: 79.9 });
    expect(all(ctx.db, "SELECT details FROM audit_log WHERE event = 'data_imported'")).toHaveLength(2);
  });

  it('séparateur virgule et décimales point, colonne en livres', async () => {
    const r = await commit({ source: 'csv', kind: 'weights', content: 'date,weight_lb\n2026-11-01,"176,4"\n2026-11-02,175.5' });
    expect(r.imported).toBe(2);
    expect(all(ctx.db, 'SELECT weight_kg FROM weights WHERE user_id = ? ORDER BY date', uid)).toEqual([{ weight_kg: 80.01 }, { weight_kg: 79.61 }]);
    // 66 lb = 29,94 kg : sous la borne de 30 kg de la saisie, ligne refusée.
    const low = await commit({ source: 'csv', kind: 'weights', content: 'date,weight_lb\n2026-11-03,66' });
    expect(low).toMatchObject({ imported: 0, errors: 1 });
  });

  it('mensurations, bien-être (compléter sans écraser), tension, journal', async () => {
    await commit({ source: 'csv', kind: 'measurements', content: 'date;waist_cm;body_fat_pct\n2026-11-01;82,5;21' });
    expect(get(ctx.db, 'SELECT waist_cm, body_fat_pct FROM measurements WHERE user_id = ?', uid)).toEqual({ waist_cm: 82.5, body_fat_pct: 21 });

    await A('PUT', '/api/wellbeing/day', { date: '2026-11-01', steps: 4000 });
    const wb = 'date;sleep_hours;steps;mood;resting_hr\n2026-11-01;7,5;9000;4;58\n2026-11-02;;12000;9;';
    const p = await preview({ source: 'csv', kind: 'wellbeing', content: wb });
    expect(p.counts).toEqual([{ kind: 'wellbeing', rows: 1, new: 0, duplicates: 1 }]);
    expect(p.errors.map((e) => [e.line, e.key])).toEqual([[3, 'range']]);
    await commit({ source: 'csv', kind: 'wellbeing', content: wb });
    const day = (await A('GET', '/api/wellbeing?from=2026-11-01&to=2026-11-01')).json<WellbeingDay[]>()[0]!;
    // Mode « ignorer » : les pas déjà saisis sont conservés, les mesures vides sont complétées.
    expect(day).toMatchObject({ sleep_min: 450, steps: 4000, mood: 4, resting_hr: 58 });

    const bp = 'measured_at;systolic;diastolic;pulse\n2026-11-01 07:30;128;84;66\n2026-11-02T06:00:00Z;120;130;';
    const r = await commit({ source: 'csv', kind: 'blood_pressure', content: bp });
    expect(r).toMatchObject({ imported: 1, errors: 1 });
    expect(get(ctx.db, 'SELECT measured_at, date FROM blood_pressure WHERE user_id = ?', uid)).toEqual({ measured_at: '2026-11-01T06:30:00.000Z', date: '2026-11-01' });

    const diary = 'date;meal;name;quantity_g;kcal;protein_g;carbs_g;fat_g\n2026-11-01;lunch;Lasagnes;350;560;30;50;25\n2026-11-01;dinner;Repas libre;;2400;80;300;90\n2026-11-01;goûter;X;;100;;;';
    const rd = await commit({ source: 'csv', kind: 'diary', content: diary });
    expect(rd).toMatchObject({ imported: 2, errors: 1 });
    const entries = (await A('GET', '/api/diary/2026-11-01')).json<{ entries: DiaryEntry[] }>().entries;
    expect(entries.map((e) => [e.name, e.meal, e.origin, Math.round(e.kcal), Math.round(e.protein_g)])).toEqual([
      ['Lasagnes', 'lunch', 'manual', 560, 30],
      ['Repas libre', 'dinner', 'quick', 2400, 80],
    ]);
    // Ré-import du même journal : aucun doublon, même en mode « remplacer ».
    expect(await commit({ source: 'csv', kind: 'diary', content: diary, mode: 'replace' })).toMatchObject({ imported: 0, skipped: 2 });
  });

  it('colonne obligatoire absente, type manquant, fichier vide', async () => {
    let res = await A('POST', '/api/data/import/preview', { source: 'csv', kind: 'weights', content: 'jour;masse\n2026-11-01;80' });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { details: { errors: Array<{ key: string; params: object }> } } }>().error.details.errors[0]).toMatchObject({ key: 'columns', params: { column: 'weight_kg' } });
    res = await A('POST', '/api/data/import/preview', { source: 'csv', content: 'date;weight_kg\n2026-11-01;80' });
    expect(res.statusCode).toBe(400);
    res = await A('POST', '/api/data/import/preview', { source: 'csv', kind: 'weights', content: '\n\n' });
    expect(res.statusCode).toBe(400);
  });
});

describe('import MyFitnessPal (Nutrition Summary)', () => {
  it('une entrée par repas et par jour, macros agrégées, repas inconnus refusés', async () => {
    const mfp = [
      'Date,Meal,Calories,Fat (g),Saturated Fat,Polyunsaturated Fat,Monounsaturated Fat,Trans Fat,Cholesterol,Sodium (mg),Potassium,Carbohydrates (g),Fiber,Sugar,Protein (g),Vitamin A,Vitamin C,Calcium,Iron,Note',
      '2026-11-10,Breakfast,412.5,12.1,4,1,5,0,200,350,300,55.2,6,20,18.3,10,5,15,10,',
      '2026-11-10,Lunch,700,25,8,2,10,0,80,900,500,80,8,10,40,,,,,',
      '2026-11-10,Lunch,100,0,0,0,0,0,0,0,0,25,1,20,0,,,,,',
      '2026-11-10,Snacks,150,8,1,1,1,0,0,10,10,15,2,10,3,,,,,',
      '2026-11-10,Elevenses,90,1,0,0,0,0,0,0,0,20,0,10,1,,,,,',
    ].join('\n');
    const p = await preview({ source: 'mfp', content: mfp });
    expect(p.counts).toEqual([{ kind: 'diary', rows: 3, new: 3, duplicates: 0 }]);
    expect(p.errors.map((e) => [e.line, e.key])).toEqual([[6, 'meal']]);
    const r = await commit({ source: 'mfp', content: mfp });
    expect(r.imported).toBe(3);
    const entries = (await A('GET', '/api/diary/2026-11-10')).json<{ entries: DiaryEntry[] }>().entries;
    expect(entries.map((e) => [e.meal, e.name, Math.round(e.kcal), Math.round(e.carbs_g)])).toEqual([
      ['breakfast', 'MyFitnessPal', 413, 55],
      ['lunch', 'MyFitnessPal', 800, 105],
      ['snack', 'MyFitnessPal', 150, 15],
    ]);
    expect(entries.every((e) => e.origin === 'quick')).toBe(true);
    // Même fichier une seconde fois : doublons ignorés.
    expect(await commit({ source: 'mfp', content: mfp })).toMatchObject({ imported: 0, skipped: 3 });
  });

  it('fichier sans colonne Calories → erreur explicite', async () => {
    const res = await A('POST', '/api/data/import/preview', { source: 'mfp', content: 'Date,Meal,Energy\n2026-11-10,Lunch,1' });
    expect(res.statusCode).toBe(400);
  });
});

describe('import JSON', () => {
  it('format fitwebapp-import (données Apple Santé) : plusieurs types, user_id ignoré', async () => {
    const doc = {
      format: 'fitwebapp-import',
      version: 1,
      weights: [{ date: '2026-11-01', weight_kg: 70.2, user_id: 999 }],
      wellbeing: [{ date: '2026-11-01', steps: 8123, sleep_min: 431, resting_hr: 57 }, { date: '2026-11-02', steps: -5 }],
      blood_pressure: [{ measured_at: '2026-11-01T06:00:00.000Z', systolic: 118, diastolic: 77 }],
    };
    const p = await preview({ source: 'json', content: JSON.stringify(doc) });
    expect(p.counts.map((c) => [c.kind, c.rows])).toEqual([
      ['weights', 1],
      ['wellbeing', 1],
      ['blood_pressure', 1],
    ]);
    expect(p.errors).toEqual([expect.objectContaining({ kind: 'wellbeing', line: 2, key: 'range' })]);
    const r = await commit({ source: 'json', content: JSON.stringify(doc), origin: 'apple_health' });
    expect(r.imported).toBe(3);
    const auditRow = get<{ details: string }>(ctx.db, "SELECT details FROM audit_log WHERE event = 'data_imported'")!;
    expect(JSON.parse(auditRow.details)).toMatchObject({ source: 'apple_health', imported: 3 });
  });

  it('ré-import de l’export du compte (fitwebapp-export)', async () => {
    await A('POST', '/api/weights', { date: '2026-11-01', weight_kg: 70 });
    await A('PUT', '/api/wellbeing/day', { date: '2026-11-01', mood: 3 });
    const exported = (await A('GET', '/api/account/export')).body;
    const B = request(ctx.app, await createUserWithSession(ctx.app, { username: 'bob' }));
    const res = await B('POST', '/api/data/import', { source: 'json', content: exported });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json<ImportResult>().imported).toBe(2);
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights WHERE user_id = ?', userIdByName(ctx.db, 'bob'))).toEqual({ n: 1 });
  });

  it('JSON invalide ou de format inconnu → 400', async () => {
    for (const content of ['{', '[]', '{"format":"autre"}', '{"format":"fitwebapp-import","weights":{}}']) {
      expect((await A('POST', '/api/data/import/preview', { source: 'json', content })).statusCode, content).toBe(400);
    }
  });
});

describe('imports malveillants et limites', () => {
  it('fichier de plus de 5 Mo → refusé avant toute analyse', async () => {
    const content = `date;weight_kg\n${'2026-11-01;80\n'.repeat(400_000)}`;
    const res = await A('POST', '/api/data/import/preview', { source: 'csv', kind: 'weights', content });
    expect([400, 413]).toContain(res.statusCode);
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights')).toEqual({ n: 0 });
  });

  it('plus de 20 000 lignes → refusé', async () => {
    const content = `date;weight_kg\n${'2026-11-01;80\n'.repeat(20_002)}`;
    const res = await A('POST', '/api/data/import/preview', { source: 'csv', kind: 'weights', content });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { details: { errors: Array<{ key: string }> } } }>().error.details.errors[0]!.key).toBe('tooManyLines');
  });

  it('formules et balises dans le fichier : stockées comme texte, neutralisées à l’export', async () => {
    const content = 'date;meal;name;kcal\n2026-11-01;lunch;=1+1;100\n2026-11-01;lunch;<img src=x>;100\n2026-11-01;lunch;"+SUM(A1:A9)";100';
    const r = await commit({ source: 'csv', kind: 'diary', content });
    expect(r).toMatchObject({ imported: 2, errors: 1 });
    const csv = (await A('GET', '/api/data/export?domain=diary')).body;
    expect(csv).toContain(";'=1+1;");
    expect(csv).toContain(";'+SUM(A1:A9);");
    expect(csv).not.toMatch(/;=1\+1;/);
  });

  it('limite de débit des imports (30 par heure)', async () => {
    const body = { source: 'csv', kind: 'weights', content: 'date;weight_kg\n2026-11-01;80' };
    for (let i = 0; i < 30; i++) expect((await A('POST', '/api/data/import/preview', body)).statusCode).toBe(200);
    expect((await A('POST', '/api/data/import/preview', body)).statusCode).toBe(429);
  });

  it('transaction : une erreur de la base annule tout l’import', async () => {
    ctx.db.exec("CREATE TRIGGER boom BEFORE INSERT ON weights WHEN NEW.date = '2026-11-03' BEGIN SELECT RAISE(ABORT, 'boom'); END");
    const res = await A('POST', '/api/data/import', { source: 'csv', kind: 'weights', content: 'date;weight_kg\n2026-11-01;80\n2026-11-02;81\n2026-11-03;82' });
    expect(res.statusCode).toBe(500);
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights')).toEqual({ n: 0 });
  });
});

describe('séances : échauffement dans l’export et le rapport (phase 20)', () => {
  it('export : séries marquées warmup / work ; rapport : même nombre de séries que le récapitulatif (échauffement et séries non faites exclus)', async () => {
    await ctx.app.close();
    const t = await makeTrainingApp();
    ctx = t;
    t.db.prepare('UPDATE auth_sessions SET reauth_at = ? WHERE user_id = ?').run(t.clock.now.toISOString(), t.userId);
    const body = workoutBody(
      '6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b',
      [
        { exercise_id: SQUAT, reps: 10, weight_kg: 20, is_warmup: true },
        { exercise_id: SQUAT, reps: 5, weight_kg: 60, is_warmup: true },
        { exercise_id: SQUAT, reps: 8, weight_kg: 80 },
        { exercise_id: SQUAT, reps: 8, weight_kg: 80 },
        { exercise_id: SQUAT, reps: 6, weight_kg: 80, done: false },
      ],
      { status: 'done', started_at: '2026-11-20T08:00:00.000Z', ended_at: '2026-11-20T09:00:00.000Z' },
    );
    expect((await t.api('PUT', `/api/workouts/${body.id}`, body)).statusCode).toBe(200);
    const csv = (await t.api('GET', '/api/data/export?domain=workouts&from=2026-11-01&to=2026-11-30')).body.split('\r\n').filter(Boolean);
    expect(csv[0]).toBe('\ufeffdate;started_at;ended_at;workout;exercise;set;set_type;group;reps;weight_kg;duration_s;done');
    expect(csv.slice(1).map((l) => l.split(';')[6])).toEqual(['warmup', 'warmup', 'work', 'work', 'work']);
    const summary = (await t.api('GET', '/api/workouts')).json<WorkoutSummary[]>();
    expect(summary[0]!.set_count).toBe(2);
    const report = (await t.api('GET', '/api/report?from=2026-11-01&to=2026-11-30&sections=training')).json<HealthReport>();
    expect(report.training!.sets).toBe(summary[0]!.set_count);
    expect(report.training!.recent[0]!.sets).toBe(2);
  });
});
