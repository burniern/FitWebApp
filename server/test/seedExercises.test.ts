import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { all, get, getMeta, openDb, run } from '../src/db/index';
import { migrate } from '../src/db/migrate';
import { HOUSE_EXERCISES } from '../src/seed/houseExercises';
import { BUILTIN_PROGRAMS } from '../src/seed/programs';
import { exerciseLabels } from '../src/services/exerciseLabels';
import { seedPrograms } from '../src/services/programs';
import {
  DEFAULT_EXERCISE_FILES,
  EXERCISES_META_KEY,
  seedExercises,
} from '../src/services/seedExercises';

const fresh = () => {
  const db = openDb(':memory:');
  migrate(db);
  return db;
};

const ftsIds = (db: ReturnType<typeof openDb>, q: string) =>
  all<{ exercise_id: string }>(db, 'SELECT exercise_id FROM exercises_fts WHERE exercises_fts MATCH ?', q).map(
    (r) => r.exercise_id,
  );

describe('import des exercices', () => {
  it('importe les 876 exercices (nom français, images relatives) et l’index plein texte, une seule fois', () => {
    const db = fresh();
    const t0 = performance.now();
    const r = seedExercises(db);
    expect(performance.now() - t0).toBeLessThan(3000);
    expect(r).toMatchObject({ imported: 876, skipped: false });
    expect(getMeta(db, EXERCISES_META_KEY)).toBe(r.version);
    // 876 exercices importés + catalogue maison (phase 18, exercices doux sans charge)
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM exercises')!.n).toBe(876 + HOUSE_EXERCISES.length);
    expect(get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM exercises_fts')!.n).toBe(876 + HOUSE_EXERCISES.length);

    const bench = get<{ name_fr: string; name_en: string; images: string; equipment: string; custom: number; sort_name: string }>(
      db,
      "SELECT * FROM exercises WHERE id = 'Barbell_Bench_Press_-_Medium_Grip'",
    )!;
    expect(bench.name_fr).toBe('Développé couché à la barre, prise moyenne');
    expect(bench.name_en).toBe('Barbell Bench Press - Medium Grip');
    expect(JSON.parse(bench.images)).toEqual([
      'Barbell_Bench_Press_-_Medium_Grip/0.jpg',
      'Barbell_Bench_Press_-_Medium_Grip/1.jpg',
    ]);
    expect(bench.sort_name).toBe('developpe couche a la barre, prise moyenne');

    // FTS : nom français sans accents, nom anglais, libellé français du muscle
    expect(ftsIds(db, '"developpe"* "couche"*')).toContain('Barbell_Bench_Press_-_Medium_Grip');
    expect(ftsIds(db, '"bench"* "press"*')).toContain('Barbell_Bench_Press_-_Medium_Grip');
    expect(ftsIds(db, 'muscles : "pectoraux"')).toContain('Barbell_Bench_Press_-_Medium_Grip');
    expect(ftsIds(db, 'muscles : "ischio"*')).toContain('Lying_Leg_Curls');

    expect(seedExercises(db)).toMatchObject({ imported: 0, skipped: true });
    db.close();
  });

  it('nouvelle version : exercices perso jamais écrasés, traduction conservée si les consignes ne changent pas', () => {
    const db = fresh();
    seedExercises(db);
    run(db, "UPDATE exercises SET instructions_fr = '[\"Allongez-vous.\"]' WHERE id IN ('Barbell_Squat', 'Plank')");
    run(
      db,
      `INSERT INTO exercises (id, user_id, name_en, name_fr, category, equipment, primary_muscles, custom, sort_name)
       VALUES ('custom-abc', 1, 'Mon exo', 'Mon exo', 'strength', NULL, '["chest"]', 1, 'mon exo')`,
    );

    const dir = mkdtempSync(join(tmpdir(), 'fw-ex-'));
    const data = JSON.parse(readFileSync(DEFAULT_EXERCISE_FILES.exercises, 'utf8')) as Array<Record<string, unknown>>;
    const squat = data.find((e) => e.id === 'Barbell_Squat')!;
    squat.instructions = ['New instruction.'];
    squat.level = 'intermediate';
    // un exercice du fichier qui porterait l'id d'un exercice perso ne l'écrase pas
    data.push({ ...squat, id: 'custom-abc', name: 'Écrasement' });
    const file = join(dir, 'exercises.json');
    writeFileSync(file, JSON.stringify(data));

    const r = seedExercises(db, { ...DEFAULT_EXERCISE_FILES, exercises: file });
    expect(r.skipped).toBe(false);
    const rows = all<{ id: string; level: string; instructions_fr: string | null; name_fr: string; custom: number }>(
      db,
      "SELECT id, level, instructions_fr, name_fr, custom FROM exercises WHERE id IN ('Barbell_Squat', 'Plank', 'custom-abc') ORDER BY id",
    );
    expect(rows).toEqual([
      { id: 'Barbell_Squat', level: 'intermediate', instructions_fr: null, name_fr: 'Squat à la barre', custom: 0 },
      { id: 'Plank', level: 'beginner', instructions_fr: '["Allongez-vous."]', name_fr: 'Planche', custom: 0 },
      { id: 'custom-abc', level: null as unknown as string, instructions_fr: null, name_fr: 'Mon exo', custom: 1 },
    ]);
    // l'index reconstruit inclut les exercices perso
    expect(ftsIds(db, '"mon"* "exo"*')).toEqual(['custom-abc']);
    db.close();
  });
});

describe('programmes tout faits', () => {
  const exercises = JSON.parse(readFileSync(DEFAULT_EXERCISE_FILES.exercises, 'utf8')) as Array<{
    id: string;
    mechanic: string | null;
    category: string;
  }>;
  const byId = new Map(exercises.map((e) => [e.id, e]));

  it('contiennent 4 programmes, 5 à 7 exercices réels par jour, séries/répétitions/repos réalistes', () => {
    expect(BUILTIN_PROGRAMS.filter((p) => !p.gentle && !p.home).map((p) => p.key)).toEqual(['fullbody-3', 'upper-lower-4', 'ppl-6', 'home-dumbbells-3']);
    for (const p of BUILTIN_PROGRAMS.filter((x) => !x.gentle && !x.home)) {
      expect(p.name.length).toBeGreaterThan(3);
      expect(p.description.length).toBeGreaterThan(20);
      for (const d of p.days) {
        expect(d.exercises.length, `${p.key} / ${d.name}`).toBeGreaterThanOrEqual(5);
        expect(d.exercises.length, `${p.key} / ${d.name}`).toBeLessThanOrEqual(7);
        expect(new Set(d.exercises.map((e) => e.exercise_id)).size).toBe(d.exercises.length);
        for (const e of d.exercises) {
          const ref = byId.get(e.exercise_id);
          expect(ref, `exercice inconnu : ${e.exercise_id}`).toBeDefined();
          expect(ref!.category).not.toBe('stretching');
          expect(e.sets).toBeGreaterThanOrEqual(3);
          expect(e.sets).toBeLessThanOrEqual(4);
          expect(e.rest_s).toBeGreaterThanOrEqual(60);
          expect(e.rest_s).toBeLessThanOrEqual(180);
          expect(e.reps).toMatch(/^\d+(-\d+)?( s)?$/);
        }
      }
    }
    const home = BUILTIN_PROGRAMS.find((p) => p.key === 'home-dumbbells-3')!;
    const equipment = JSON.parse(readFileSync(DEFAULT_EXERCISE_FILES.exercises, 'utf8')) as Array<{ id: string; equipment: string | null }>;
    const eq = new Map(equipment.map((e) => [e.id, e.equipment]));
    for (const d of home.days) for (const e of d.exercises) expect(['dumbbell', 'body only', null]).toContain(eq.get(e.exercise_id));
    expect(Object.keys(exerciseLabels().muscles)).toContain('chest');
  });

  it('import idempotent, mise à jour si la définition change (état conservé)', () => {
    const db = fresh();
    expect(seedPrograms(db, '2026-12-01T00:00:00Z')).toEqual({ inserted: BUILTIN_PROGRAMS.length, updated: 0 });
    expect(seedPrograms(db, '2026-12-02T00:00:00Z')).toEqual({ inserted: 0, updated: 0 });
    const pid = get<{ id: number }>(db, "SELECT id FROM programs WHERE builtin_key = 'upper-lower-4'")!.id;
    run(
      db,
      "INSERT INTO user_program_state (user_id, program_id, active, next_day_index, updated_at) VALUES (1, ?, 1, 2, '2026-12-02')",
      pid,
    );
    const state = () =>
      get<{ active: number; next_day_index: number }>(
        db,
        'SELECT active, next_day_index FROM user_program_state WHERE user_id = 1 AND program_id = ?',
        pid,
      );

    const changed = BUILTIN_PROGRAMS.map((p) =>
      p.key === 'upper-lower-4' ? { ...p, description: 'Nouvelle description', days: p.days.slice(0, 3) } : p,
    );
    expect(seedPrograms(db, '2026-12-03T00:00:00Z', changed)).toEqual({ inserted: 0, updated: 1 });
    const row = get<{ description: string; days: string; source: string; user_id: number | null }>(
      db,
      "SELECT * FROM programs WHERE builtin_key = 'upper-lower-4'",
    )!;
    expect(row).toMatchObject({ description: 'Nouvelle description', source: 'builtin', user_id: null });
    expect(state()).toEqual({ active: 1, next_day_index: 2 });
    expect(JSON.parse(row.days)).toHaveLength(3);

    const shorter = BUILTIN_PROGRAMS.map((p) => (p.key === 'upper-lower-4' ? { ...p, days: p.days.slice(0, 2) } : p));
    seedPrograms(db, '2026-12-04T00:00:00Z', shorter);
    expect(state()).toEqual({ active: 1, next_day_index: 0 });
    db.close();
  });
});
