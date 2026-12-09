import Anthropic from '@anthropic-ai/sdk';
import type { BetaMessage, MessageCreateParamsNonStreaming } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiError, Program, ProgramDraft, ProgramInput, WorkoutTemplate } from '../../shared/types';
import { all, run } from '../src/db/index';
import { allowedExercises } from '../src/services/aiTraining';
import type { ClaudeClient } from '../src/types';
import { BENCH, makeTrainingApp, setNextDayIndex, SQUAT, type TrainingContext } from './training.helpers';

let ctx: TrainingContext;
afterEach(async () => {
  await ctx.app.close();
});

const custom: ProgramInput = {
  name: 'Mon programme',
  description: 'Deux jours simples',
  days_per_week: 2,
  level: 'beginner',
  goal: 'strength',
  days: [
    { name: 'Jour A', exercises: [{ exercise_id: SQUAT, sets: 5, reps: '5', rest_s: 180 }] },
    { name: 'Jour B', exercises: [{ exercise_id: BENCH, sets: 5, reps: '5', rest_s: 180, notes: 'Pause sur la poitrine' }] },
  ],
};

describe('modèles de séance', () => {
  it('CRUD complet avec validation des exercices', async () => {
    ctx = await makeTrainingApp();
    expect((await ctx.api('GET', '/api/templates')).json()).toEqual([]);
    const input = {
      name: 'Haut du corps',
      notes: '',
      exercises: [
        { exercise_id: BENCH, sets: 4, reps: '6-8', rest_s: 150, notes: '' },
        { exercise_id: 'Pullups', sets: 3, reps: '8', rest_s: 120 },
      ],
    };
    const created = await ctx.api('POST', '/api/templates', input);
    expect(created.statusCode).toBe(201);
    const t = created.json<WorkoutTemplate>();
    expect(t).toMatchObject({
      name: 'Haut du corps',
      notes: null,
      exercises: [
        { exercise_id: BENCH, sets: 4, reps: '6-8', rest_s: 150 },
        { exercise_id: 'Pullups', sets: 3, reps: '8', rest_s: 120 },
      ],
      created_at: '2026-12-01T10:00:00.000Z',
    });
    expect(t.exercises[0]).not.toHaveProperty('notes');

    ctx.clock.now = new Date('2026-12-02T10:00:00.000Z');
    const updated = await ctx.api('PUT', `/api/templates/${t.id}`, { ...input, name: 'Haut', notes: 'Lourd' });
    expect(updated.json<WorkoutTemplate>()).toMatchObject({ name: 'Haut', notes: 'Lourd', updated_at: '2026-12-02T10:00:00.000Z' });
    expect((await ctx.api('GET', `/api/templates/${t.id}`)).json<WorkoutTemplate>().name).toBe('Haut');
    expect((await ctx.api('GET', '/api/templates')).json<WorkoutTemplate[]>()).toHaveLength(1);

    const unknown = await ctx.api('POST', '/api/templates', { ...input, exercises: [{ exercise_id: 'Nope', sets: 3, reps: '8', rest_s: 60 }] });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json<ApiError>().error).toMatchObject({ code: 'VALIDATION', message: 'Exercice inconnu : Nope.' });
    expect((await ctx.api('POST', '/api/templates', { ...input, exercises: [] })).statusCode).toBe(400);
    expect((await ctx.api('POST', '/api/templates', { ...input, exercises: [{ exercise_id: BENCH, sets: 0, reps: '8', rest_s: 60 }] })).statusCode).toBe(400);
    expect((await ctx.api('PUT', '/api/templates/999', input)).statusCode).toBe(404);

    expect((await ctx.api('DELETE', `/api/templates/${t.id}`)).statusCode).toBe(204);
    expect((await ctx.api('DELETE', `/api/templates/${t.id}`)).statusCode).toBe(404);
  });
});

describe('programmes', () => {
  it('liste les 4 programmes tout faits valides', async () => {
    ctx = await makeTrainingApp();
    const list = (await ctx.api('GET', '/api/programs')).json<Program[]>();
    expect(list.filter((p) => !p.gentle && !p.home).map((p) => p.name).sort()).toEqual(
      ['Full body 3×/semaine', 'Full body maison haltères', 'Push/Pull/Legs 6×/semaine', 'Upper/Lower 4×/semaine'].sort(),
    );
    // Phase 18 : programmes doux (seniors), signalés par `gentle`.
    expect(list.filter((p) => p.gentle).map((p) => p.name).sort()).toEqual(
      ['Force douce, sur chaise', 'Mobilité douce', 'Remise en forme 60+', 'Équilibre et prévention des chutes'].sort(),
    );
    const ul = list.find((p) => p.name.startsWith('Upper'))!;
    expect(ul).toMatchObject({ source: 'builtin', days_per_week: 4, level: 'intermediate', active: false, next_day_index: 0 });
    expect(ul.days).toHaveLength(4);
    const ppl = list.find((p) => p.name.startsWith('Push'))!;
    expect(ppl.days.map((d) => d.name)).toEqual(['Push — Poussée', 'Pull — Tirage', 'Legs — Jambes']);
    // tous les exercices référencés existent
    const ids = list.flatMap((p) => p.days.flatMap((d) => d.exercises.map((e) => e.exercise_id)));
    for (const id of new Set(ids)) expect((await ctx.api('GET', `/api/exercises/${id}`)).statusCode, id).toBe(200);
    expect((await ctx.api('GET', '/api/programs/9999')).statusCode).toBe(404);
  });

  it('création (custom ou brouillon IA), modification, suppression ; builtin protégés et duplicables', async () => {
    ctx = await makeTrainingApp();
    const created = await ctx.api('POST', '/api/programs', custom);
    expect(created.statusCode).toBe(201);
    const p = created.json<Program>();
    expect(p).toMatchObject({ source: 'custom', name: 'Mon programme', active: false, next_day_index: 0 });
    expect(p.days[1]!.exercises[0]!.notes).toBe('Pause sur la poitrine');

    const draft: ProgramDraft = { ...custom, name: 'Brouillon IA', source: 'ai', rationale: 'Parce que.' };
    const fromAi = (await ctx.api('POST', '/api/programs', draft)).json<Program>();
    expect(fromAi.source).toBe('ai');
    expect(fromAi).not.toHaveProperty('rationale');

    const bad = await ctx.api('POST', '/api/programs', {
      ...custom,
      days: [{ name: 'X', exercises: [{ exercise_id: 'Inconnu_1', sets: 3, reps: '8', rest_s: 60 }] }],
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json<ApiError>().error.message).toContain('Inconnu_1');
    expect((await ctx.api('POST', '/api/programs', { ...custom, days: [] })).statusCode).toBe(400);
    expect((await ctx.api('POST', '/api/programs', { ...custom, level: 'pro' })).statusCode).toBe(400);

    // modification : next_day_index ramené à 0 si le jour n'existe plus
    setNextDayIndex(ctx, p.id, 1);
    const upd = await ctx.api('PUT', `/api/programs/${p.id}`, { ...custom, name: 'Renommé', days: custom.days.slice(0, 1) });
    expect(upd.json<Program>()).toMatchObject({ name: 'Renommé', next_day_index: 0 });
    expect(upd.json<Program>().days).toHaveLength(1);

    const builtin = (await ctx.api('GET', '/api/programs')).json<Program[]>().find((x) => x.source === 'builtin')!;
    const put = await ctx.api('PUT', `/api/programs/${builtin.id}`, custom);
    expect(put.statusCode).toBe(400);
    expect(put.json<ApiError>().error.message).toContain('dupliquez');
    expect((await ctx.api('DELETE', `/api/programs/${builtin.id}`)).statusCode).toBe(400);

    const dup = await ctx.api('POST', `/api/programs/${builtin.id}/duplicate`);
    expect(dup.statusCode).toBe(201);
    const copy = dup.json<Program>();
    expect(copy).toMatchObject({ source: 'custom', name: `${builtin.name} (copie)`, days: builtin.days, active: false });
    expect((await ctx.api('PUT', `/api/programs/${copy.id}`, { ...custom, name: 'Ma version' })).statusCode).toBe(200);

    expect((await ctx.api('DELETE', `/api/programs/${p.id}`)).statusCode).toBe(204);
    expect((await ctx.api('GET', `/api/programs/${p.id}`)).statusCode).toBe(404);
  });

  it('activation : un seul programme actif, prochain jour remis à 0 ; désactivation', async () => {
    ctx = await makeTrainingApp();
    const list = (await ctx.api('GET', '/api/programs')).json<Program[]>();
    const [a, b] = [list[0]!, list[1]!];
    await ctx.api('POST', `/api/programs/${a.id}/activate`);
    setNextDayIndex(ctx, b.id, 1);
    const res = await ctx.api('POST', `/api/programs/${b.id}/activate`);
    expect(res.json<Program>()).toMatchObject({ id: b.id, active: true, next_day_index: 0 });
    const actives = all<{ program_id: number }>(
      ctx.db,
      'SELECT program_id FROM user_program_state WHERE user_id = ? AND active = 1',
      ctx.userId,
    );
    expect(actives).toEqual([{ program_id: b.id }]);
    const after = (await ctx.api('GET', '/api/programs')).json<Program[]>();
    expect(after[0]!.id).toBe(b.id); // le programme actif en premier
    // réactiver le programme déjà actif ne remet pas la rotation à zéro
    setNextDayIndex(ctx, b.id, 1);
    expect((await ctx.api('POST', `/api/programs/${b.id}/activate`)).json<Program>().next_day_index).toBe(1);
    expect((await ctx.api('POST', `/api/programs/${b.id}/deactivate`)).json<Program>().active).toBe(false);
    expect((await ctx.api('POST', '/api/programs/9999/activate')).statusCode).toBe(404);
  });
});

// ───────────── Génération IA ─────────────

function message(text: string, extra: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: 'msg_test',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content: [{ type: 'text', text, citations: null }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 9000, output_tokens: 1200 },
    ...extra,
  } as unknown as BetaMessage;
}

function fakeClaude(impl: (p: MessageCreateParamsNonStreaming) => Promise<BetaMessage>) {
  const calls: MessageCreateParamsNonStreaming[] = [];
  const client: ClaudeClient = { beta: { messages: { create: async (p) => (calls.push(p), impl(p)) } } };
  return { client, calls };
}

const request = {
  days_per_week: 3,
  session_minutes: 60,
  level: 'beginner',
  goal: 'hypertrophy',
  equipment: 'home_dumbbells',
  notes: 'Genou gauche fragile',
} as const;

const aiDay = (name: string, ids: string[]) => ({
  name,
  exercises: ids.map((exercise_id) => ({ exercise_id, sets: 3, reps: '8-12', rest_s: 90, notes: '' })),
});

const aiProgram = {
  name: 'Full body haltères',
  description: 'Trois séances complètes à la maison.',
  rationale: 'Fréquence 3 pour un débutant.',
  days: [
    aiDay('Jour A', ['Dumbbell_Squat', 'Dumbbell_Floor_Press', 'Inventé_Par_IA', BENCH]),
    aiDay('Jour B', ['Stiff-Legged_Dumbbell_Deadlift', 'One-Arm_Dumbbell_Row']),
    aiDay('Jour C', ['Split_Squat_with_Dumbbells', 'Pushups']),
  ],
};

describe('POST /api/ai/generate-program', () => {
  it('liste compacte d’exercices filtrée selon le matériel et le niveau', async () => {
    ctx = await makeTrainingApp();
    const home = allowedExercises(ctx.db, ctx.userId, 'home_dumbbells', 'beginner');
    const bw = allowedExercises(ctx.db, ctx.userId, 'bodyweight', 'expert');
    const gym = allowedExercises(ctx.db, ctx.userId, 'full_gym', 'intermediate');
    expect(home.map((e) => e.id)).toContain('Dumbbell_Squat');
    expect(home.map((e) => e.id)).not.toContain(BENCH);
    expect(home.map((e) => e.id)).not.toContain('Arnold_Dumbbell_Press'); // intermédiaire
    expect(bw.map((e) => e.id)).toContain('Pushups');
    expect(bw.map((e) => e.id)).not.toContain('Dumbbell_Squat');
    expect(gym.map((e) => e.id)).toContain(BENCH);
    expect(gym.map((e) => e.id)).not.toContain('Front_Barbell_Squat'); // expert
    const cats = all<{ id: string; category: string }>(ctx.db, 'SELECT id, category FROM exercises');
    const cat = new Map(cats.map((c) => [c.id, c.category]));
    expect(gym.every((e) => !['stretching', 'cardio'].includes(cat.get(e.id)!))).toBe(true);
    expect(home.find((e) => e.id === 'Dumbbell_Squat')).toEqual({
      id: 'Dumbbell_Squat',
      name: 'Squat aux haltères',
      muscles: 'Quadriceps',
      equipment: 'Haltères',
    });
  });

  it('renvoie un brouillon validé ; ids inconnus ou hors liste autorisée (matériel, niveau) retirés ; prompt en français avec profil et liste autorisée', async () => {
    const { client, calls } = fakeClaude(async () => message(JSON.stringify(aiProgram)));
    ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
    await ctx.api('PUT', '/api/profile', {
      sex: 'female',
      birth_date: '1990-06-15',
      height_cm: 168,
      weight_kg: 62,
      activity_level: 'moderate',
      goal: 'lose',
      weekly_rate_kg: 0.5,
      targets_mode: 'auto',
    });
    const res = await ctx.api('POST', '/api/ai/generate-program', request);
    expect(res.statusCode).toBe(200);
    const draft = res.json<ProgramDraft>();
    expect(draft).toEqual({
      name: 'Full body haltères',
      description: 'Trois séances complètes à la maison.',
      days_per_week: 3,
      level: 'beginner',
      goal: 'hypertrophy',
      source: 'ai',
      rationale: 'Fréquence 3 pour un débutant.',
      days: [
        { name: 'Jour A', exercises: [
          // Dumbbell_Floor_Press (intermédiaire) et BENCH (barre) ne figuraient pas dans la liste autorisée.
          { exercise_id: 'Dumbbell_Squat', sets: 3, reps: '8-12', rest_s: 90 },
        ] },
        { name: 'Jour B', exercises: [
          { exercise_id: 'Stiff-Legged_Dumbbell_Deadlift', sets: 3, reps: '8-12', rest_s: 90 },
          { exercise_id: 'One-Arm_Dumbbell_Row', sets: 3, reps: '8-12', rest_s: 90 },
        ] },
        { name: 'Jour C', exercises: [
          { exercise_id: 'Split_Squat_with_Dumbbells', sets: 3, reps: '8-12', rest_s: 90 },
          { exercise_id: 'Pushups', sets: 3, reps: '8-12', rest_s: 90 },
        ] },
      ],
    });

    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call).toMatchObject({
      // Modèle de la fonction programme (Claude Sonnet 5.5) : repli serveur et effort explicite.
      model: 'claude-sonnet-5-5',
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { format: { type: 'json_schema' } },
    });
    const prompt = call.messages[0]!.content as string;
    expect(prompt).toContain('sexe : femme');
    expect(prompt).toContain('âge : 36 ans');
    expect(prompt).toContain('poids : 62 kg');
    expect(prompt).toContain('objectif nutritionnel : perte de poids');
    expect(prompt).toContain('3 séances par semaine, 60 minutes');
    expect(prompt).toContain('Genou gauche fragile');
    expect(prompt).toContain('Dumbbell_Squat | Squat aux haltères | Quadriceps | Haltères');
    expect(prompt).not.toContain(BENCH);
    expect(typeof call.system).toBe('string');
    expect(all(ctx.db, "SELECT * FROM ai_usage WHERE kind = 'program'")).toHaveLength(1);

    // le brouillon s'enregistre tel quel
    const saved = await ctx.api('POST', '/api/programs', draft);
    expect(saved.statusCode).toBe(201);
    expect(saved.json<Program>().source).toBe('ai');
  });

  it('bornes appliquées, jours en trop tronqués', async () => {
    const extra = {
      ...aiProgram,
      days: [
        { name: 'J1', exercises: [{ exercise_id: 'Pushups', sets: 40, reps: '  ', rest_s: 5000, notes: ' Lent ' }] },
        aiDay('J2', ['Dumbbell_Squat']),
        aiDay('J3', ['Dumbbell_Squat']),
        aiDay('J4', ['Dumbbell_Squat']),
      ],
    };
    const { client } = fakeClaude(async () => message(JSON.stringify(extra)));
    ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
    const draft = (await ctx.api('POST', '/api/ai/generate-program', request)).json<ProgramDraft>();
    expect(draft.days).toHaveLength(3);
    expect(draft.days[0]!.exercises[0]).toEqual({ exercise_id: 'Pushups', sets: 10, reps: '8-12', rest_s: 600, notes: 'Lent' });
  });

  it('erreurs : jour vide après filtrage, jours manquants, JSON invalide, refus, quota, clé absente, validation', async () => {
    const scenarios: Array<[string, () => Promise<BetaMessage>, number, string]> = [
      ['jour vide', async () => message(JSON.stringify({ ...aiProgram, days: [aiDay('A', ['Faux']), aiProgram.days[1], aiProgram.days[2]] })), 502, 'AI_ERROR'],
      ['jours manquants', async () => message(JSON.stringify({ ...aiProgram, days: aiProgram.days.slice(0, 2) })), 502, 'AI_ERROR'],
      ['JSON illisible', async () => message('pas du json'), 502, 'AI_ERROR'],
      ['schéma invalide', async () => message(JSON.stringify({ name: 'x' })), 502, 'AI_ERROR'],
      ['refus', async () => message('', { stop_reason: 'refusal' }), 422, 'AI_ERROR'],
      ['tronqué', async () => message('{"name":', { stop_reason: 'max_tokens' }), 502, 'AI_ERROR'],
      [
        'quota',
        async () => {
          throw new Anthropic.RateLimitError(429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, 'x', new Headers());
        },
        429,
        'AI_QUOTA',
      ],
    ];
    for (const [label, impl, status, code] of scenarios) {
      const { client } = fakeClaude(impl);
      ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
      const res = await ctx.api('POST', '/api/ai/generate-program', request);
      expect(res.statusCode, label).toBe(status);
      expect(res.json<ApiError>().error.code, label).toBe(code);
      await ctx.app.close();
    }

    const { client, calls } = fakeClaude(async () => message('{}'));
    ctx = await makeTrainingApp({ anthropicApiKey: 'sk-test' }, { claude: client });
    for (const bad of [{ ...request, days_per_week: 7 }, { ...request, equipment: 'piscine' }, { ...request, session_minutes: 10 }]) {
      const res = await ctx.api('POST', '/api/ai/generate-program', bad);
      expect(res.statusCode).toBe(400);
      expect(res.json<ApiError>().error.code).toBe('VALIDATION');
    }
    expect(calls).toHaveLength(0);
    await ctx.app.close();

    ctx = await makeTrainingApp();
    const off = await ctx.api('POST', '/api/ai/generate-program', request);
    expect(off.statusCode).toBe(503);
    expect(off.json<ApiError>().error.code).toBe('AI_DISABLED');
  });
});
