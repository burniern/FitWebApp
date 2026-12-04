/**
 * Coach de musculation (docs/COACH.md, phase 11) : lieux, matériel, liens exercice ↔ équipement, fourchettes,
 * suggestions de charge et séance proposée. 100 % gratuit, sans IA. Toute ressource d'autrui → 404.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type {
  CoachSessionResponse,
  CoachSuggestion,
  ExerciseEquipmentLink,
  ExerciseTarget,
  GymEquipment,
  GymEquipmentConfig,
  GymLocation,
  TemplateExercise,
} from '../../../shared/types';
import { get, run, transaction } from '../db/index';
import { AppError, badRequest, notFound } from '../errors';
import { userIdOf } from '../plugins/auth';
import {
  buildSuggestions,
  catalogEquipmentOf,
  effectiveTarget,
  ensureDefaultLocation,
  getTargetRow,
  listCustomTargets,
  listEquipment,
  listLinks,
  listLocations,
  loadEquipment,
  loadLocation,
  MAX_EQUIPMENT,
  MAX_LOCATIONS,
  proposeSession,
  requireEquipment,
  requireLocation,
  setDefaultLocation,
  settingsJson,
  trainingProfile,
  upsertLink,
} from '../services/coach';
import { idParamSchema } from '../services/dates';
import { userTimeZone } from '../services/preferences';
import { assertExercisesExist, getExerciseRow } from '../services/exercises';
import { getProgramRow, parseDays } from '../services/programs';
import { exerciseIdSchema } from '../services/trainingSchemas';

// ───────────── Schémas ─────────────

const name = (max: number) =>
  z.string({ error: 'Nom obligatoire.' }).trim().min(1, 'Nom obligatoire.').max(max, `Nom trop long (${max} caractères au maximum).`);
const kg = (label: string, min: number, max: number) =>
  z
    .number({ error: `${label} : nombre attendu (kg).` })
    .min(min, `${label} : minimum ${String(min).replace('.', ',')} kg.`)
    .max(max, `${label} : ${max} kg au maximum.`)
    .refine((v) => Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6, `${label} : précision au gramme au maximum.`);
const positiveId = (label: string) =>
  z.number({ error: `${label} invalide.` }).int(`${label} invalide.`).positive(`${label} invalide.`);
const weightList = (label: string, max: number) =>
  z.array(kg(label, 0.25, max), { error: `${label} : liste attendue.` }).min(1, `${label} : au moins un poids.`).max(100, `${label} : 100 poids au maximum.`);
const plates = z
  .array(
    z.strictObject({
      kg: kg('Disque', 0.25, 50),
      pairs: z.number({ error: 'Nombre de paires invalide.' }).int('Nombre de paires entier attendu.').min(1, 'Au moins 1 paire.').max(20, '20 paires au maximum.'),
    }),
    { error: 'Disques : liste attendue.' },
  )
  .max(20, '20 sortes de disques au maximum.');

const common = { location_id: positiveId('Lieu'), name: name(80) };

const EQUIPMENT_SCHEMAS = {
  dumbbells_fixed: z.strictObject({ ...common, kind: z.literal('dumbbells'), mode: z.literal('fixed'), weights_kg: weightList('Haltère', 200) }),
  dumbbells_adjustable: z.strictObject({
    ...common,
    kind: z.literal('dumbbells'),
    mode: z.literal('adjustable'),
    handle_kg: kg('Poignée', 0, 50),
    plates_kg: plates,
  }),
  barbell: z.strictObject({ ...common, kind: z.literal('barbell'), bar_kg: kg('Barre', 0, 50), plates_kg: plates }),
  machine: z
    .strictObject({
      ...common,
      kind: z.literal('machine'),
      step_kg: kg('Pas', 0.25, 50),
      min_kg: kg('Minimum', 0, 1000),
      max_kg: kg('Maximum', 0, 1000),
      micro_kg: kg('Micro-plaque', 0.25, 10).nullable().optional(),
    })
    .refine((m) => m.max_kg >= m.min_kg, { path: ['max_kg'], message: 'Le maximum doit être supérieur ou égal au minimum.' }),
  kettlebells: z.strictObject({ ...common, kind: z.literal('kettlebells'), weights_kg: weightList('Kettlebell', 100) }),
  bands: z.strictObject({
    ...common,
    kind: z.literal('bands'),
    levels: z
      .array(z.string().trim().min(1, 'Niveau vide.').max(30, 'Niveau : 30 caractères au maximum.'), { error: 'Niveaux : liste attendue.' })
      .min(1, 'Au moins un niveau.')
      .max(10, '10 niveaux au maximum.'),
  }),
  bodyweight: z.strictObject({
    ...common,
    kind: z.literal('bodyweight'),
    added_weights_kg: z.array(kg('Lest', 0.25, 200)).max(50, '50 lests au maximum.'),
  }),
} as const;

const kindSchema = z.object({
  kind: z.enum(['dumbbells', 'barbell', 'machine', 'kettlebells', 'bands', 'bodyweight'], {
    error: 'Type d’équipement invalide (dumbbells, barbell, machine, kettlebells, bands ou bodyweight).',
  }),
  mode: z.unknown().optional(),
});

/** Validation en deux temps : type (et mode des haltères), puis réglages stricts du type. */
function parseEquipment(body: unknown): { location_id: number; name: string; config: GymEquipmentConfig } {
  const { kind, mode } = kindSchema.parse(body);
  let schemaKey: keyof typeof EQUIPMENT_SCHEMAS;
  if (kind === 'dumbbells') {
    if (mode !== 'fixed' && mode !== 'adjustable') throw badRequest('Haltères : mode « fixed » (liste de poids) ou « adjustable » (réglables) attendu.');
    schemaKey = mode === 'fixed' ? 'dumbbells_fixed' : 'dumbbells_adjustable';
  } else {
    schemaKey = kind;
  }
  const { location_id, name: n, ...config } = EQUIPMENT_SCHEMAS[schemaKey].parse(body);
  const cfg = config as GymEquipmentConfig;
  if (cfg.kind === 'machine' && cfg.micro_kg === undefined) cfg.micro_kg = null;
  if (cfg.kind === 'dumbbells' && cfg.mode === 'fixed') cfg.weights_kg = [...new Set(cfg.weights_kg)].sort((a, b) => a - b);
  if (cfg.kind === 'kettlebells') cfg.weights_kg = [...new Set(cfg.weights_kg)].sort((a, b) => a - b);
  if (cfg.kind === 'bodyweight') cfg.added_weights_kg = [...new Set(cfg.added_weights_kg)].sort((a, b) => a - b);
  if (cfg.kind === 'machine') {
    const count = Math.floor((cfg.max_kg - cfg.min_kg) / cfg.step_kg);
    if (count > 2000) throw badRequest('Machine : trop de paliers (pas trop petit pour l’écart minimum-maximum).');
  }
  return { location_id, name: n, config: cfg };
}

const locationInputSchema = z.strictObject({
  name: name(60),
  is_default: z.boolean({ error: 'Lieu par défaut : booléen attendu.' }).optional(),
});

const linkInputSchema = z.strictObject({ exercise_id: exerciseIdSchema, equipment_id: positiveId('Équipement') });

const targetInputSchema = z
  .strictObject({
    rep_min: z.number({ error: 'Répétitions minimum invalides.' }).int('Nombre entier attendu.').min(1, 'Minimum : 1 répétition.').max(100, '100 répétitions au maximum.'),
    rep_max: z.number({ error: 'Répétitions maximum invalides.' }).int('Nombre entier attendu.').min(1, 'Maximum : au moins 1 répétition.').max(100, '100 répétitions au maximum.'),
    work_sets: z.number({ error: 'Nombre de séries invalide.' }).int('Nombre entier attendu.').min(1, 'Au moins 1 série.').max(10, '10 séries au maximum.'),
    method: z.literal('double_progression', { error: 'Méthode invalide (double_progression).' }).optional(),
  })
  .refine((t) => t.rep_min <= t.rep_max, { path: ['rep_max'], message: 'Le maximum doit être supérieur ou égal au minimum.' });

const optionalId = (label: string) =>
  z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number({ error: `${label} invalide.` }).int(`${label} invalide.`).positive(`${label} invalide.`).optional());

const equipmentQuerySchema = z.strictObject({ location_id: optionalId('Lieu') });
const linksQuerySchema = z.strictObject({
  location_id: optionalId('Lieu'),
  exercise_id: z.preprocess((v) => (v === '' ? undefined : v), exerciseIdSchema.optional()),
});

const csv = (v: unknown) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()) : v);
const suggestionsQuerySchema = z
  .strictObject({
    exercise_ids: z.preprocess(
      csv,
      z.array(exerciseIdSchema, { error: 'Paramètre « exercise_ids » obligatoire (liste séparée par des virgules).' }).min(1, 'Au moins un exercice.').max(40, '40 exercices au maximum.'),
    ),
    location_id: optionalId('Lieu'),
    equipment_ids: z.preprocess(
      csv,
      z.array(z.coerce.number({ error: 'Équipement invalide.' }).int('Équipement invalide.').min(-1, 'Équipement invalide (-1 = aucun, 0 = automatique).')).optional(),
    ),
    template_id: optionalId('Modèle'),
    program_id: optionalId('Programme'),
    day_index: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number({ error: 'Jour invalide.' }).int('Jour invalide.').min(0, 'Jour invalide.').max(50, 'Jour invalide.').optional()),
  })
  .superRefine((q, ctx) => {
    if (q.equipment_ids && q.equipment_ids.length !== q.exercise_ids.length) {
      ctx.addIssue({ code: 'custom', path: ['equipment_ids'], message: '« equipment_ids » doit avoir autant d’éléments que « exercise_ids » (0 = automatique, -1 = aucun).' });
    }
    if (q.day_index !== undefined && q.program_id === undefined) {
      ctx.addIssue({ code: 'custom', path: ['day_index'], message: '« day_index » exige « program_id ».' });
    }
  });

const muscleKeys = ['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings', 'lats', 'lower back', 'middle back', 'neck', 'quadriceps', 'shoulders', 'traps', 'triceps'] as const;

const sessionSchema = z.strictObject({
  minutes: z.number({ error: 'Durée obligatoire (minutes).' }).int('Durée entière attendue.').min(20, 'Durée : 20 min au minimum.').max(120, 'Durée : 120 min au maximum.'),
  location_id: positiveId('Lieu').nullable().optional(),
  avoid_muscles: z.array(z.enum(muscleKeys, { error: 'Muscle inconnu.' }), { error: 'Muscles à éviter : liste attendue.' }).max(17).optional().default([]),
  focus: z.enum(['full', 'upper', 'lower', 'push', 'pull', 'legs'], { error: 'Orientation invalide (full, upper, lower, push, pull ou legs).' }).nullable().optional(),
  comfort: z.boolean({ error: 'Mode confort : booléen attendu.' }).optional(),
  use_program: z.boolean({ error: 'Programme : booléen attendu.' }).optional(),
  seed: z.number({ error: 'Graine invalide.' }).int('Graine invalide.').min(0, 'Graine invalide.').max(4_294_967_295, 'Graine invalide.').optional(),
});

const exerciseParam = z.object({ exerciseId: exerciseIdSchema });

// ───────────── Routes ─────────────

export async function coachRoutes(app: FastifyInstance): Promise<void> {
  const { db } = app.deps;
  const nowIso = () => app.deps.now().toISOString();
  /** Exercice du catalogue ou de l'utilisateur ; 404 sinon (exercice personnel d'autrui compris). */
  const requireExercise = (userId: number, id: string) => {
    const row = getExerciseRow(db, userId, id);
    if (!row) throw notFound('Exercice introuvable.');
    return row;
  };
  /** Lieu demandé (à l'utilisateur, sinon 404) ou lieu par défaut (créé à la première utilisation). */
  const locationOf = (userId: number, id: number | null | undefined): number =>
    id ? requireLocation(db, userId, id).id : ensureDefaultLocation(db, userId, nowIso());

  // Lieux
  app.get('/api/coach/locations', async (request): Promise<GymLocation[]> => listLocations(db, userIdOf(request), nowIso()));

  app.post('/api/coach/locations', async (request, reply) => {
    const input = locationInputSchema.parse(request.body);
    const userId = userIdOf(request);
    const now = nowIso();
    ensureDefaultLocation(db, userId, now);
    const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM gym_locations WHERE user_id = ?', userId)!.n;
    if (n >= MAX_LOCATIONS) {
      throw new AppError(409, 'CONFLICT', `${MAX_LOCATIONS} lieux au maximum.`, undefined, { key: 'coach_max_locations', params: { max: MAX_LOCATIONS } });
    }
    const id = transaction(db, () => {
      const { lastInsertRowid } = run(
        db,
        'INSERT INTO gym_locations (user_id, name, is_default, created_at, updated_at) VALUES (?, ?, 0, ?, ?)',
        userId,
        input.name,
        now,
        now,
      );
      if (input.is_default) setDefaultLocation(db, userId, lastInsertRowid, now);
      return lastInsertRowid;
    });
    return reply.status(201).send(loadLocation(db, userId, id));
  });

  app.put('/api/coach/locations/:id', async (request): Promise<GymLocation> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    requireLocation(db, userId, id);
    const input = locationInputSchema.parse(request.body);
    const now = nowIso();
    transaction(db, () => {
      run(db, 'UPDATE gym_locations SET name = ?, updated_at = ? WHERE id = ? AND user_id = ?', input.name, now, id, userId);
      // Un lieu par défaut le reste tant qu'un autre ne le devient pas.
      if (input.is_default) setDefaultLocation(db, userId, id, now);
    });
    return loadLocation(db, userId, id);
  });

  app.delete('/api/coach/locations/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    transaction(db, () => {
      const row = requireLocation(db, userId, id);
      run(db, 'DELETE FROM gym_locations WHERE id = ? AND user_id = ?', id, userId);
      if (row.is_default === 1) {
        const next = get<{ id: number }>(db, 'SELECT id FROM gym_locations WHERE user_id = ? ORDER BY id LIMIT 1', userId);
        if (next) run(db, 'UPDATE gym_locations SET is_default = 1, updated_at = ? WHERE id = ? AND user_id = ?', nowIso(), next.id, userId);
      }
    });
    return reply.status(204).send();
  });

  // Équipements
  app.get('/api/coach/equipment', async (request): Promise<GymEquipment[]> => {
    const q = equipmentQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    if (q.location_id !== undefined) requireLocation(db, userId, q.location_id);
    return listEquipment(db, userId, q.location_id);
  });

  app.post('/api/coach/equipment', async (request, reply) => {
    const input = parseEquipment(request.body);
    const userId = userIdOf(request);
    requireLocation(db, userId, input.location_id);
    const n = get<{ n: number }>(db, 'SELECT COUNT(*) AS n FROM gym_equipment WHERE user_id = ?', userId)!.n;
    if (n >= MAX_EQUIPMENT) {
      throw new AppError(409, 'CONFLICT', `${MAX_EQUIPMENT} équipements au maximum.`, undefined, { key: 'coach_max_equipment', params: { max: MAX_EQUIPMENT } });
    }
    const now = nowIso();
    const { lastInsertRowid } = run(
      db,
      'INSERT INTO gym_equipment (user_id, location_id, kind, name, settings, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      userId,
      input.location_id,
      input.config.kind,
      input.name,
      settingsJson(input.config),
      now,
      now,
    );
    return reply.status(201).send(loadEquipment(db, userId, lastInsertRowid));
  });

  app.put('/api/coach/equipment/:id', async (request): Promise<GymEquipment> => {
    const { id } = idParamSchema.parse(request.params);
    const userId = userIdOf(request);
    const existing = requireEquipment(db, userId, id);
    const input = parseEquipment(request.body);
    requireLocation(db, userId, input.location_id);
    transaction(db, () => {
      run(
        db,
        'UPDATE gym_equipment SET location_id = ?, kind = ?, name = ?, settings = ?, updated_at = ? WHERE id = ? AND user_id = ?',
        input.location_id,
        input.config.kind,
        input.name,
        settingsJson(input.config),
        nowIso(),
        id,
        userId,
      );
      // Équipement déplacé dans un autre lieu : ses liens suivent (s'il n'y a pas déjà un lien pour l'exercice).
      if (existing.location_id !== input.location_id) {
        run(
          db,
          `DELETE FROM exercise_equipment_link WHERE user_id = ? AND equipment_id = ? AND exercise_id IN
             (SELECT exercise_id FROM exercise_equipment_link WHERE user_id = ? AND location_id = ?)`,
          userId,
          id,
          userId,
          input.location_id,
        );
        run(db, 'UPDATE exercise_equipment_link SET location_id = ? WHERE user_id = ? AND equipment_id = ?', input.location_id, userId, id);
      }
    });
    return loadEquipment(db, userId, id);
  });

  app.delete('/api/coach/equipment/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(db, 'DELETE FROM gym_equipment WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Équipement introuvable.');
    return reply.status(204).send();
  });

  // Liens exercice ↔ équipement
  app.get('/api/coach/links', async (request): Promise<ExerciseEquipmentLink[]> => {
    const q = linksQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    if (q.location_id !== undefined) requireLocation(db, userId, q.location_id);
    return listLinks(db, userId, q);
  });

  app.post('/api/coach/links', async (request, reply) => {
    const input = linkInputSchema.parse(request.body);
    const userId = userIdOf(request);
    assertExercisesExist(db, userId, [input.exercise_id]);
    return reply.status(201).send(upsertLink(db, userId, input.exercise_id, input.equipment_id, nowIso()));
  });

  app.delete('/api/coach/links/:id', async (request, reply) => {
    const { id } = idParamSchema.parse(request.params);
    const { changes } = run(db, 'DELETE FROM exercise_equipment_link WHERE id = ? AND user_id = ?', id, userIdOf(request));
    if (changes === 0) throw notFound('Lien introuvable.');
    return reply.status(204).send();
  });

  // Fourchettes
  app.get('/api/coach/targets', async (request): Promise<ExerciseTarget[]> => listCustomTargets(db, userIdOf(request)));

  app.get('/api/coach/targets/:exerciseId', async (request): Promise<ExerciseTarget> => {
    const { exerciseId } = exerciseParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, exerciseId);
    return effectiveTarget(db, userId, exerciseId, {}, trainingProfile(db, userId));
  });

  app.put('/api/coach/targets/:exerciseId', async (request): Promise<ExerciseTarget> => {
    const { exerciseId } = exerciseParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, exerciseId);
    const input = targetInputSchema.parse(request.body);
    run(
      db,
      `INSERT INTO exercise_targets (user_id, exercise_id, rep_min, rep_max, work_sets, method, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, exercise_id) DO UPDATE SET rep_min = excluded.rep_min, rep_max = excluded.rep_max,
         work_sets = excluded.work_sets, method = excluded.method, updated_at = excluded.updated_at`,
      userId,
      exerciseId,
      input.rep_min,
      input.rep_max,
      input.work_sets,
      input.method ?? 'double_progression',
      nowIso(),
    );
    return effectiveTarget(db, userId, exerciseId, {}, trainingProfile(db, userId));
  });

  app.delete('/api/coach/targets/:exerciseId', async (request, reply) => {
    const { exerciseId } = exerciseParam.parse(request.params);
    const userId = userIdOf(request);
    requireExercise(userId, exerciseId);
    if (getTargetRow(db, userId, exerciseId)) {
      run(
        db,
        'UPDATE exercise_targets SET rep_min = NULL, rep_max = NULL, work_sets = NULL, updated_at = ? WHERE user_id = ? AND exercise_id = ?',
        nowIso(),
        userId,
        exerciseId,
      );
    }
    return reply.status(204).send();
  });

  // Suggestions (séance libre, modèle ou programme)
  app.get('/api/coach/suggestions', async (request): Promise<CoachSuggestion[]> => {
    const q = suggestionsQuerySchema.parse(request.query ?? {});
    const userId = userIdOf(request);
    assertExercisesExist(db, userId, q.exercise_ids);
    const locationId = locationOf(userId, q.location_id);
    const equipmentIds = q.equipment_ids ?? [];
    for (const id of equipmentIds) if (id > 0) requireEquipment(db, userId, id);
    let template: TemplateExercise[] | undefined;
    if (q.template_id !== undefined) {
      const t = get<{ exercises: string }>(db, 'SELECT exercises FROM workout_templates WHERE id = ? AND user_id = ?', q.template_id, userId);
      if (!t) throw notFound('Modèle de séance introuvable.');
      try {
        const v = JSON.parse(t.exercises) as unknown;
        template = Array.isArray(v) ? (v as TemplateExercise[]) : [];
      } catch {
        template = [];
      }
    }
    let programDay: TemplateExercise[] | undefined;
    if (q.program_id !== undefined) {
      const p = getProgramRow(db, userId, q.program_id);
      if (!p) throw notFound('Programme introuvable.');
      const days = parseDays(p.days);
      const day = days[q.day_index ?? p.next_day_index % Math.max(1, days.length)];
      programDay = day ? day.exercises : days.flatMap((d) => d.exercises);
    }
    const catalog = catalogEquipmentOf(db, userId, [...new Set(q.exercise_ids)]);
    return buildSuggestions(
      db,
      userId,
      locationId,
      q.exercise_ids.map((exercise_id, i) => ({
        exercise_id,
        catalog_equipment: catalog.get(exercise_id) ?? null,
        // 0 / absent : choix automatique ; -1 : aucun équipement (pas par défaut) ; n > 0 : vérifié ci-dessus.
        equipment_id: equipmentIds[i] ? equipmentIds[i] : null,
      })),
      { template, programDay },
    );
  });

  // Séance proposée par le coach
  app.post('/api/coach/session', async (request): Promise<CoachSessionResponse> => {
    const input = sessionSchema.parse(request.body);
    const userId = userIdOf(request);
    const locationId = locationOf(userId, input.location_id);
    return proposeSession(
      db,
      userId,
      locationId,
      {
        minutes: input.minutes,
        avoid_muscles: input.avoid_muscles,
        focus: input.focus ?? null,
        comfort: input.comfort,
        use_program: input.use_program,
        seed: input.seed,
      },
      { now: app.deps.now(), tz: userTimeZone(db, userId, app.deps.config.tz), dataDir: app.deps.config.dataDir },
    );
  });
}
