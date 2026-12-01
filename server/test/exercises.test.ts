import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, Exercise, ExerciseMeta, ExerciseProgress, ExerciseSummary, LastPerformance } from '../../shared/types';
import { all } from '../src/db/index';
import type { ClaudeClient } from '../src/types';
import { BENCH, makeTrainingApp, SQUAT, workoutBody, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx.app.close();
});

function message(text: string, extra: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 800, output_tokens: 200 },
    ...extra,
  } as unknown as BetaMessage;
}

function fakeClaude(impl: (p: MessageCreateParamsNonStreaming) => Promise<BetaMessage>) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  const client: ClaudeClient = {
    beta: { messages: { create: async (p) => (calls.push(p), impl(p)) } },
  };
  return { client, calls };
}

describe('GET /api/exercises', () => {
  it('recherche plein texte insensible aux accents : « developpe couche » → « Développé couché… »', async () => {
    ctx = await makeTrainingApp();
    const res = await ctx.api('GET', '/api/exercises?q=developpe%20couche&limit=10');
    expect(res.statusCode).toBe(200);
    const items = res.json<ExerciseSummary[]>();
    expect(items.length).toBeGreaterThanOrEqual(5);
    expect(items[0]!.name).toMatch(/^Développé couché/);
    expect(items.slice(0, 5).every((e) => e.name.startsWith('Développé couché'))).toBe(true);
    expect(items.map((e) => e.id)).toContain(BENCH);
    expect(items[0]).toMatchObject({ category: 'strength', custom: false, images: [] });
    expect(Object.keys(items[0]!).sort()).toEqual(
      ['category', 'custom', 'equipment', 'id', 'images', 'level', 'name', 'primary_muscles'].sort(),
    );
  });

  it('classement : « squat » → les squats courants avant les variantes exotiques, puis les noms qui ne commencent pas par le terme', async () => {
    ctx = await makeTrainingApp();
    const items = (await ctx.api('GET', '/api/exercises?q=squat&limit=200')).json<ExerciseSummary[]>();
    const ids = items.map((e) => e.id);
    const pos = (id: string) => {
      const i = ids.indexOf(id);
      expect(i, id).toBeGreaterThanOrEqual(0);
      return i;
    };
    expect(items[0]!.id).toBe('Barbell_Squat'); // « Squat à la barre »
    expect(items.slice(0, 8).every((e) => /^squat\b/i.test(e.name))).toBe(true);
    const common = ['Barbell_Squat', 'Dumbbell_Squat', 'Bodyweight_Squat'];
    const exotic = ['Box_Squat_with_Chains', 'Zercher_Squats', 'Squat_with_Chains', 'Kneeling_Squat', 'Speed_Squats'];
    for (const c of common) for (const x of exotic) expect(pos(c), `${c} avant ${x}`).toBeLessThan(pos(x));
    for (const c of common) expect(pos(c)).toBeLessThan(10);
    // Tous les noms commençant par « Squat » passent avant « Goblet squat » / « Hack squat ».
    const lastSquatFirst = Math.max(...items.flatMap((e, i) => (/^squat\b/i.test(e.name) ? [i] : [])));
    expect(lastSquatFirst).toBeLessThan(pos('Goblet_Squat'));
    expect(lastSquatFirst).toBeLessThan(pos('Hack_Squat'));

    // Un exercice personnalisé (ou déjà pratiqué) remonte en tête de son groupe.
    const created = await ctx.api('POST', '/api/exercises', { name: 'Squat maison', equipment: null, primary_muscles: ['quadriceps'] });
    expect(created.statusCode).toBe(201);
    const after = (await ctx.api('GET', '/api/exercises?q=squat&limit=5')).json<ExerciseSummary[]>();
    expect(after[0]!.name).toBe('Squat maison');
  });

  it('recherche par nom anglais, par muscle en français, préfixes', async () => {
    ctx = await makeTrainingApp();
    const en = (await ctx.api('GET', '/api/exercises?q=bench%20press')).json<ExerciseSummary[]>();
    expect(en.map((e) => e.id)).toContain(BENCH);
    const muscle = (await ctx.api('GET', '/api/exercises?q=pectoraux&limit=200')).json<ExerciseSummary[]>();
    expect(muscle.map((e) => e.id)).toContain(BENCH);
    const prefix = (await ctx.api('GET', '/api/exercises?q=souleve%20ter')).json<ExerciseSummary[]>();
    expect(prefix[0]!.name).toMatch(/^Soulevé de terre/);
    const none = (await ctx.api('GET', '/api/exercises?q=zzzzzz')).json<ExerciseSummary[]>();
    expect(none).toEqual([]);
    const symbols = await ctx.api('GET', '/api/exercises?q=%22%2A%28');
    expect(symbols.statusCode).toBe(200);
    expect(symbols.json()).toEqual([]);
  });

  it('filtres par clés (muscle, matériel, catégorie), tri par nom sans accents, pagination', async () => {
    ctx = await makeTrainingApp();
    const chestDb = (await ctx.api('GET', '/api/exercises?muscle=chest&equipment=dumbbell&limit=200')).json<ExerciseSummary[]>();
    expect(chestDb.length).toBeGreaterThan(5);
    expect(chestDb.every((e) => e.primary_muscles.includes('chest') && e.equipment === 'dumbbell')).toBe(true);
    const names = chestDb.map((e) => e.name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));

    const stretch = (await ctx.api('GET', '/api/exercises?category=stretching&limit=200')).json<ExerciseSummary[]>();
    expect(stretch).toHaveLength(123);
    const cardio = (await ctx.api('GET', '/api/exercises?category=cardio')).json<ExerciseSummary[]>();
    expect(cardio).toHaveLength(14);

    // « Poids du corps » inclut les exercices sans matériel indiqué
    const bw = (await ctx.api('GET', '/api/exercises?equipment=body%20only&limit=200')).json<ExerciseSummary[]>();
    expect(bw.length).toBe(188);
    expect(bw.every((e) => e.equipment === 'body only' || e.equipment === null)).toBe(true);

    const page1 = (await ctx.api('GET', '/api/exercises?limit=10&offset=0')).json<ExerciseSummary[]>();
    const page2 = (await ctx.api('GET', '/api/exercises?limit=10&offset=10')).json<ExerciseSummary[]>();
    expect(page1).toHaveLength(10);
    expect(page2[0]!.id).not.toBe(page1[0]!.id);
    const all50 = (await ctx.api('GET', '/api/exercises')).json<ExerciseSummary[]>();
    expect(all50).toHaveLength(50);

    const searchFiltered = (await ctx.api('GET', '/api/exercises?q=developpe&equipment=machine')).json<ExerciseSummary[]>();
    expect(searchFiltered.length).toBeGreaterThan(0);
    expect(searchFiltered.every((e) => e.equipment === 'machine')).toBe(true);
  });

  it('paramètres invalides → 400 VALIDATION en français', async () => {
    ctx = await makeTrainingApp();
    for (const url of ['/api/exercises?muscle=wings', '/api/exercises?equipment=spaceship', '/api/exercises?limit=0', '/api/exercises?limit=500']) {
      const res = await ctx.api('GET', url);
      expect(res.statusCode, url).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
    const unauth = await ctx.app.inject({ method: 'GET', url: '/api/exercises' });
    expect(unauth.statusCode).toBe(401);
  });
});

describe('détail, méta et exercices perso', () => {
  it('GET /api/exercises/meta → libellés français triés', async () => {
    ctx = await makeTrainingApp();
    const meta = (await ctx.api('GET', '/api/exercises/meta')).json<ExerciseMeta>();
    expect(meta.muscles).toHaveLength(17);
    expect(meta.muscles).toContainEqual({ key: 'chest', label: 'Pectoraux' });
    expect(meta.equipment).toContainEqual({ key: 'body only', label: 'Poids du corps' });
    expect(meta.categories).toContainEqual({ key: 'stretching', label: 'Étirements' });
    expect(meta.muscles[0]!.label).toBe('Abdominaux');
  });

  it('GET /api/exercises/:id → Exercise (consignes en anglais tant que non traduites) ; 404', async () => {
    ctx = await makeTrainingApp();
    const ex = (await ctx.api('GET', `/api/exercises/${BENCH}`)).json<Exercise>();
    expect(ex).toMatchObject({
      id: BENCH,
      name: 'Développé couché à la barre, prise moyenne',
      name_en: 'Barbell Bench Press - Medium Grip',
      category: 'strength',
      level: 'beginner',
      equipment: 'barbell',
      primary_muscles: ['chest'],
      instructions_lang: 'en',
      custom: false,
    });
    expect(ex.instructions.length).toBeGreaterThan(2);
    const missing = await ctx.api('GET', '/api/exercises/Inexistant');
    expect(missing.statusCode).toBe(404);
    expect(missing.json<ApiError>().error.message).toBe('Exercice introuvable.');
    expect((await ctx.api('GET', '/api/exercises/..%2Fetc')).statusCode).toBe(400);
  });

  it('POST /api/exercises crée un exercice perso recherchable', async () => {
    ctx = await makeTrainingApp();
    const res = await ctx.api('POST', '/api/exercises', {
      name: 'Pompes sur anneaux lestées',
      equipment: 'other',
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps', 'chest'],
      instructions: ['Placez les anneaux à hauteur de hanches.', 'Descendez lentement.'],
    });
    expect(res.statusCode).toBe(201);
    const ex = res.json<Exercise>();
    expect(ex.id).toMatch(/^custom-[0-9a-f]{12}$/);
    expect(ex).toMatchObject({
      name: 'Pompes sur anneaux lestées',
      category: 'strength',
      custom: true,
      primary_muscles: ['chest'],
      secondary_muscles: ['triceps'],
      instructions: ['Placez les anneaux à hauteur de hanches.', 'Descendez lentement.'],
      instructions_lang: 'fr',
      images: [],
    });
    const found = (await ctx.api('GET', '/api/exercises?q=pompes%20anneaux')).json<ExerciseSummary[]>();
    expect(found[0]!.id).toBe(ex.id);

    const bad = await ctx.api('POST', '/api/exercises', { name: '', equipment: null, primary_muscles: [] });
    expect(bad.statusCode).toBe(400);
    const badMuscle = await ctx.api('POST', '/api/exercises', { name: 'X', equipment: null, primary_muscles: ['ailes'] });
    expect(badMuscle.json<ApiError>().error.message).toContain('Muscle inconnu');
  });
});

describe('POST /api/exercises/:id/translate', () => {
  it('traduit via Claude, met en cache (idempotent, un seul appel)', async () => {
    const { client, calls } = fakeClaude(async (p) => {
      const text = (p.messages[0]!.content as string);
      const instr = JSON.parse(text.slice(text.indexOf('['))) as string[];
      return message(JSON.stringify({ instructions: instr.map((_, i) => `Consigne ${i + 1} en français.`) }));
    });
    ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
    const res = await ctx.api('POST', `/api/exercises/${BENCH}/translate`);
    expect(res.statusCode).toBe(200);
    const ex = res.json<Exercise>();
    expect(ex.instructions_lang).toBe('fr');
    expect(ex.instructions[0]).toBe('Consigne 1 en français.');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      model: 'claude-opus-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { format: { type: 'json_schema' } },
    });

    const again = await ctx.api('POST', `/api/exercises/${BENCH}/translate`);
    expect(again.json<Exercise>()).toEqual(ex);
    expect(calls).toHaveLength(1);
    const get = await ctx.api('GET', `/api/exercises/${BENCH}`);
    expect(get.json<Exercise>().instructions_lang).toBe('fr');
    expect(all(ctx.db, "SELECT * FROM ai_usage WHERE kind = 'translate'")).toHaveLength(1);
  });

  it('sans clé → AI_DISABLED ; réponse invalide → AI_ERROR ; 404', async () => {
    ctx = await makeTrainingApp();
    const off = await ctx.api('POST', `/api/exercises/${BENCH}/translate`);
    expect(off.statusCode).toBe(503);
    expect(off.json<ApiError>().error.code).toBe('AI_DISABLED');
    await ctx.app.close();

    const { client } = fakeClaude(async () => message('{"instructions": "pas un tableau"}'));
    ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
    const bad = await ctx.api('POST', `/api/exercises/${BENCH}/translate`);
    expect(bad.statusCode).toBe(502);
    expect(bad.json<ApiError>().error.code).toBe('AI_ERROR');
    expect((await ctx.api('GET', `/api/exercises/${BENCH}`)).json<Exercise>().instructions_lang).toBe('en');
    expect((await ctx.api('POST', '/api/exercises/Nope/translate')).statusCode).toBe(404);
  });
});

describe('dernière performance et progression', () => {
  async function seedHistory() {
    // 3 séances terminées + 1 active, dans le désordre
    const w = [
      { id: '00000000-0000-4000-8000-000000000001', at: '2026-11-03T08:00:00.000Z', sets: [[60, 8], [70, 5], [70, 5]] },
      { id: '00000000-0000-4000-8000-000000000002', at: '2026-11-10T08:00:00.000Z', sets: [[75, 5], [75, 5], [60, 10]] },
      { id: '00000000-0000-4000-8000-000000000003', at: '2026-11-06T08:00:00.000Z', sets: [[72.5, 3]] },
    ];
    for (const x of w) {
      const body = workoutBody(
        x.id,
        [
          { exercise_id: BENCH, reps: 10, weight_kg: 40, is_warmup: true },
          ...x.sets.map(([kg, reps]) => ({ exercise_id: BENCH, reps: reps!, weight_kg: kg! })),
          { exercise_id: BENCH, reps: 5, weight_kg: 100, done: false },
          { exercise_id: SQUAT, reps: 5, weight_kg: 100 },
        ],
        { status: 'done', started_at: x.at, ended_at: x.at.replace('08:00', '09:00') },
      );
      expect((await ctx.api('PUT', `/api/workouts/${x.id}`, body)).statusCode).toBe(200);
    }
    await ctx.api(
      'PUT',
      '/api/workouts/00000000-0000-4000-8000-000000000009',
      workoutBody('00000000-0000-4000-8000-000000000009', [{ exercise_id: BENCH, reps: 1, weight_kg: 200 }], {
        started_at: '2026-11-20T08:00:00.000Z',
      }),
    );
  }

  it('GET /api/exercises/:id/last → séries faites de la dernière séance terminée, ou null', async () => {
    ctx = await makeTrainingApp();
    const none = await ctx.api('GET', `/api/exercises/${BENCH}/last`);
    expect(none.statusCode).toBe(200);
    expect(none.json()).toBeNull();
    await seedHistory();
    const last = (await ctx.api('GET', `/api/exercises/${BENCH}/last`)).json<LastPerformance>();
    expect(last).toEqual({
      workout_id: '00000000-0000-4000-8000-000000000002',
      date: '2026-11-10T08:00:00.000Z',
      sets: [
        { reps: 10, weight_kg: 40, is_warmup: true },
        { reps: 5, weight_kg: 75, is_warmup: false },
        { reps: 5, weight_kg: 75, is_warmup: false },
        { reps: 10, weight_kg: 60, is_warmup: false },
      ],
    });
    expect((await ctx.api('GET', '/api/exercises/Nope/last')).statusCode).toBe(404);
  });

  it('GET /api/exercises/:id/progress → historique chronologique et records (échauffement et séries non faites exclus)', async () => {
    ctx = await makeTrainingApp();
    await seedHistory();
    const p = (await ctx.api('GET', `/api/exercises/${BENCH}/progress`)).json<ExerciseProgress>();
    expect(p.exercise_id).toBe(BENCH);
    expect(p.sessions.map((s) => s.date)).toEqual([
      '2026-11-03T08:00:00.000Z',
      '2026-11-06T08:00:00.000Z',
      '2026-11-10T08:00:00.000Z',
    ]);
    expect(p.sessions[0]).toEqual({
      workout_id: '00000000-0000-4000-8000-000000000001',
      date: '2026-11-03T08:00:00.000Z',
      best_weight_kg: 70,
      best_e1rm_kg: 81.67, // 70 × (1 + 5/30)
      volume_kg: 1180, // 480 + 350 + 350
      sets: 3,
    });
    expect(p.sessions[2]).toMatchObject({ best_weight_kg: 75, best_e1rm_kg: 87.5, volume_kg: 1350 });
    expect(p.records).toEqual({
      exercise_id: BENCH,
      exercise_name: 'Développé couché à la barre, prise moyenne',
      max_weight_kg: 75,
      max_weight_reps: 5,
      max_weight_date: '2026-11-10T08:00:00.000Z',
      best_e1rm_kg: 87.5,
      best_e1rm_date: '2026-11-10T08:00:00.000Z',
      best_volume_kg: 1350,
      best_volume_date: '2026-11-10T08:00:00.000Z',
    });
    const empty = (await ctx.api('GET', '/api/exercises/Plank/progress')).json<ExerciseProgress>();
    expect(empty).toEqual({ exercise_id: 'Plank', sessions: [], records: null });
  });
});
