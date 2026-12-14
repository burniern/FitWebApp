/**
 * Matrice IDOR (docs/SECURITE.md §5.1) : deux utilisateurs A et B. A crée une ressource de chaque type ; pour chaque
 * route à identifiant, B reçoit 404 (jamais 403) et la ressource de A est inchangée ; les listes, recherches,
 * tableau de bord, records et résumés de B ne contiennent rien de A. Un garde-fou échoue si une route à paramètre
 * n'est pas couverte par la matrice.
 */
import { randomUUID } from 'node:crypto';
import type { BetaMessage } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  BatchPlan,
  BatchPlanSummary,
  BatchRecipe,
  CoachSuggestion,
  ExerciseEquipmentLink,
  GymEquipment,
  GymLocation,
  Dashboard,
  DiaryEntry,
  ExerciseProgress,
  ExerciseSummary,
  Food,
  FoodSearchResponse,
  MealFavorite,
  MeResponse,
  Program,
  Recipe,
  Reminder,
  UserPreferences,
  Workout,
  WorkoutTemplate,
} from '../../shared/types';
import { all, get } from '../src/db/index';
import { createInvitation } from '../src/services/invitations';
import { insertDonation, refreshSupporter } from '../src/services/donations';
import { createInviteCode } from '../src/services/inviteCodes';
import { seedPrograms } from '../src/services/programs';
import { tick } from '../src/services/scheduler';
import { seedExercises } from '../src/services/seedExercises';
import { seedSwissFoods } from '../src/services/seedFoods';
import type { ClaudeClient, PushSender, PushTarget } from '../src/types';
import { fakeDns, fakeTime, MARMITON_REAL, recipeWeb } from './batch.helpers';
import { per100, request } from './fixtures';
import { createUserWithSession, makeApp, userIdByName, type TestContext } from './helpers';
import { registeredRoutes } from './routes.helpers';
import { BENCH, workoutBody } from './training.helpers';

/** Marqueur présent dans tous les noms créés par A : ne doit jamais apparaître dans une réponse à B. */
const MARK = 'Zorglub';
const DATE = '2026-12-01';
const PER100_MEMORY = { kcal: 140, protein_g: 3, carbs_g: 28, fat_g: 2, fiber_g: null, sugars_g: null, sat_fat_g: null, salt_g: null };
const APPLE = 'https://web.push.apple.com/QGuQyavXutnMcRo';
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const KEYS = { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' };

const FOOD = {
  name: `${MARK} barre`,
  brand: null,
  category: 'Snacks',
  barcode: '7612345678901',
  serving_g: 40,
  serving_label: '1 barre (40 g)',
  kcal: 380,
  protein_g: 20,
  carbs_g: 40,
  fat_g: 12,
};
const ITEM = (foodId: number | null) => ({ food_id: foodId, name: `${MARK} item`, quantity_g: 100, per100: per100(200, 10, 20, 5) });
const PROFILE = {
  sex: 'female', birth_date: '1990-05-05', height_cm: 168, weight_kg: 62, activity_level: 'light',
  goal: 'maintain', weekly_rate_kg: 0, targets_mode: 'auto',
};
const CYCLING = { enabled: false, gap_mode: 'custom', gap_kcal: 300, split: 'proportional', training_days_source: 'manual', training_days_per_week: 4 };
const REMINDER = { kind: 'custom', label: `${MARK} rappel`, time: '18:00', days: [1, 2, 3, 4, 5, 6, 7], enabled: true };

interface Ids {
  weight: number;
  measurement: number;
  food: number;
  recipeFood: number;
  entry: number;
  water: number;
  mealFavorite: number;
  recipe: number;
  exercise: string;
  template: number;
  program: number;
  workout: string;
  set: string;
  cardio: string;
  reminder: number;
  passkey: string;
  session: string;
  user: number;
  invitation: number;
  inviteCode: number;
  donation: number;
  plan: number;
  planRecipe: number;
  shoppingKey: string;
  slot: number;
  libraryRecipe: number;
  location: number;
  equipment: number;
  link: number;
  fast: number;
  fastActive: number;
  photoMemory: number;
  // Phase 22 (social, partage, liste de courses)
  carol: string;
  dave: string;
  friendRequest: number;
  group: number;
  groupInvite: number;
  challenge: number;
  share: number;
  shoppingItem: number;
  bloodPressure: number;
  shortcutToken: number;
  shortcutSecret: string;
}

let ctx: TestContext;
let A: ReturnType<typeof request>;
let B: ReturnType<typeof request>;
let bCookie = '';
let ids: Ids;
let claudeCalls = 0;
const sent: string[] = [];

const pushMock: PushSender = {
  async send(target: PushTarget) {
    sent.push(target.endpoint);
  },
};

const claude: ClaudeClient = {
  beta: {
    messages: {
      create: async () => {
        claudeCalls++;
        return {
          id: 'm',
          type: 'message',
          role: 'assistant',
          model: 'claude-opus-5-5',
          content: [{ type: 'text', text: JSON.stringify({ instructions: ['Traduit.'] }), citations: null }],
          stop_reason: 'end_turn',
          stop_sequence: null,
          usage: { input_tokens: 1, output_tokens: 1 },
        } as unknown as BetaMessage;
      },
    },
  },
};

async function ok<T>(res: Promise<{ statusCode: number; body: string; json: <U>() => U }>, status = 200): Promise<T> {
  const r = await res;
  expect(r.statusCode, r.body).toBe(status);
  return r.json<T>();
}

/** A crée une ressource de chaque type. */
async function createResourcesOfA(): Promise<Ids> {
  await ok(A('PUT', '/api/profile', PROFILE));
  // Phase 18 : objectifs jours d'entraînement / de repos et type d'un jour choisi par A.
  await ok(A('PUT', '/api/cycling', { ...CYCLING, enabled: true }));
  await ok(A('PUT', '/api/cycling/day', { date: DATE, type: 'training' }));
  const weight = await ok<{ id: number }>(A('POST', '/api/weights', { date: '2026-11-30', weight_kg: 61.5, note: MARK }));
  const measurement = await ok<{ id: number }>(A('POST', '/api/measurements', { date: DATE, waist_cm: 70 }));
  const food = await ok<Food>(A('POST', '/api/foods', FOOD), 201);
  const entry = await ok<DiaryEntry>(
    A('POST', '/api/diary/entries', { date: DATE, meal: 'lunch', quantity_g: 50, food_id: food.id, origin: 'search' }),
    201,
  );
  const water = await ok<{ id: number }>(A('POST', '/api/diary/water', { date: DATE, ml: 500 }), 201);
  const mealFavorite = await ok<MealFavorite>(
    A('POST', '/api/meal-favorites', { name: `${MARK} repas`, meal: 'lunch', items: [ITEM(food.id)] }),
    201,
  );
  const recipe = await ok<Recipe>(A('POST', '/api/recipes', { name: `${MARK} soupe`, servings: 2, items: [ITEM(food.id)] }), 201);
  const exercise = await ok<{ id: string }>(
    A('POST', '/api/exercises', {
      name: `${MARK} curl`,
      equipment: null,
      primary_muscles: ['biceps'],
    }),
    201,
  );
  const tplBody = { name: `${MARK} modèle`, notes: null, exercises: [{ exercise_id: exercise.id, sets: 3, reps: '10', rest_s: 60 }] };
  const template = await ok<WorkoutTemplate>(A('POST', '/api/templates', tplBody), 201);
  const program = await ok<Program>(
    A('POST', '/api/programs', {
      name: `${MARK} programme`,
      description: '',
      days_per_week: 2,
      level: 'beginner',
      goal: 'general',
      days: [
        { name: 'Jour A', exercises: [{ exercise_id: exercise.id, sets: 3, reps: '10', rest_s: 60 }] },
        { name: 'Jour B', exercises: [{ exercise_id: BENCH, sets: 3, reps: '10', rest_s: 60 }] },
      ],
    }),
    201,
  );
  await ok(A('POST', `/api/programs/${program.id}/activate`));
  // Coach (phase 11) : lieu, équipement, lien, fourchette de l'exercice personnel.
  const location = await ok<GymLocation>(A('POST', '/api/coach/locations', { name: `${MARK} salle`, is_default: true }), 201);
  const equipment = await ok<GymEquipment>(
    A('POST', '/api/coach/equipment', { location_id: location.id, name: `${MARK} barre`, kind: 'barbell', bar_kg: 20, plates_kg: [{ kg: 10, pairs: 2 }] }),
    201,
  );
  const link = await ok<ExerciseEquipmentLink>(A('POST', '/api/coach/links', { exercise_id: BENCH, equipment_id: equipment.id }), 201);
  await ok(A('PUT', `/api/coach/targets/${exercise.id}`, { rep_min: 6, rep_max: 10, work_sets: 4 }));
  const workoutId = randomUUID();
  const setId = randomUUID();
  const body = workoutBody(
    workoutId,
    [
      { exercise_id: exercise.id, reps: 10, weight_kg: 20, id: setId },
      { exercise_id: BENCH, reps: 5, weight_kg: 80 },
    ],
    { name: `${MARK} séance`, started_at: '2026-12-01T08:00:00.000Z', program_id: program.id, program_day_index: 0 },
  );
  (body as { location_id?: number }).location_id = location.id;
  (body.sets[1] as { equipment_id?: number }).equipment_id = equipment.id;
  await ok(A('PUT', `/api/workouts/${workoutId}`, body));
  await ok(A('POST', `/api/workouts/${workoutId}/finish`));
  // Une seconde séance active (tableau de bord, /api/workouts/active).
  const active = randomUUID();
  await ok(A('PUT', `/api/workouts/${active}`, workoutBody(active, [{ exercise_id: BENCH, reps: 5, weight_kg: 85 }], { name: `${MARK} en cours` })));
  // Séance de cardio de A (phase 18).
  const cardioId = randomUUID();
  await ok(A('PUT', `/api/cardio/${cardioId}`, { activity: 'run', started_at: '2026-12-01T07:00:00.000Z', duration_s: 1800, distance_m: 5000, notes: `${MARK} footing` }));
  const reminder = await ok<Reminder>(A('POST', '/api/reminders', REMINDER), 201);
  await ok(A('POST', `/api/foods/${SWISS_ID}/favorite`, { favorite: true }));
  await ok(A('POST', '/api/push/subscribe', { endpoint: APPLE, keys: KEYS }), 201);
  await ok(A('POST', '/api/push/rest-timer', { seconds: 60, exercise_name: MARK }));
  // Passkey et session de A (identifiants publics), invitation (créée par un admin fictif).
  const uidA = userIdByName(ctx.db, 'alice');
  ctx.db
    .prepare(`INSERT INTO passkeys (id, user_id, public_key, name, created_at) VALUES ('cred-de-alice', ?, x'00', ?, ?)`)
    .run(uidA, `${MARK} iPhone`, DATE);
  const session = get<{ public_id: string }>(ctx.db, 'SELECT public_id FROM auth_sessions WHERE user_id = ?', uidA)!.public_id;
  const invitation = createInvitation(ctx.db, ctx.clock.now, { role: 'user', suggestedName: MARK }).row.id;
  const inviteCode = createInviteCode(ctx.db, ctx.config.encryptionKey, ctx.clock.now, { uses: 5, days: 7, createdBy: null }).row.id;
  // Don de A (phase 15) : saisi en base, comme le ferait le super admin ou le webhook Stripe.
  const nowIso = ctx.clock.now.toISOString();
  const donation = insertDonation(
    ctx.db,
    { userId: uidA, source: 'twint', amountCents: 2500, currency: 'CHF', externalRef: `${MARK}-twint`, donatedAt: nowIso, createdBy: null },
    nowIso,
  ).row.id;
  refreshSupporter(ctx.db, ctx.config, uidA, nowIso);
  // Batch cooking : cuisine, recette importée, plan généré (créneaux, courses).
  await ok(A('PUT', '/api/batch/kitchen', { appliances: ['oven', 'hob', 'blender'], aisle_order: [...AISLES_KEYS].reverse() }));
  const libraryRecipe = await ok<BatchRecipe>(A('POST', '/api/batch/library', { url: MARMITON_REAL }), 201);
  const summary = await ok<BatchPlanSummary>(
    A('POST', '/api/batch/plans', {
      start_date: DATE, days: 2, meals: ['lunch', 'dinner'], recipe_count: 2, same_dish_lunch_dinner: false,
      max_session_minutes: 180, max_recipe_minutes: 90, diet: [], exclusions: [], wishes: [], extra_people: 0,
      use_library: true,
    }),
    202,
  );
  await ctx.app.batch.whenIdle();
  // Phase 21 : bien-être, tension, réglages et jeton de Raccourci de A.
  await ok(A('PUT', '/api/wellbeing/settings', { enabled: true, vitals_enabled: true, today_card: true }));
  await ok(A('PUT', '/api/wellbeing/day', { date: DATE, sleep_min: 444, steps: 4321, mood: 4 }));
  const bloodPressure = await ok<{ id: number }>(A('POST', '/api/blood-pressure', { measured_at: '2026-12-01T07:00:00Z', systolic: 121, diastolic: 79, note: MARK }), 201);
  const reauthA = ctx.db.prepare('UPDATE auth_sessions SET reauth_at = ? WHERE user_id = ?');
  reauthA.run(ctx.clock.now.toISOString(), userIdByName(ctx.db, 'alice'));
  const shortcut = await ok<{ token: string; item: { id: number } }>(
    A('POST', '/api/shortcut-tokens', { name: `${MARK} iPhone`, scopes: ['water:write', 'steps:write'], expires_days: 30 }),
    201,
  );
  const plan = await ok<BatchPlan>(A('GET', `/api/batch/plans/${summary.id}`));
  expect(plan.status).toBe('done');
  // Phase 19 : un jeûne terminé, un jeûne en cours, une correction photo mémorisée, le bilan du lundi activé.
  const t0 = new Date(ctx.app.deps.now().getTime() - 20 * 3600_000).toISOString();
  const fastDone = await ok<{ id: number }>(
    A('POST', '/api/fasts', { client_id: '11111111-1111-4111-8111-111111111111', started_at: t0, target_minutes: 960, preset: '16:8' }),
    201,
  );
  await ok(A('POST', `/api/fasts/${fastDone.id}/end`, { ended_at: new Date(ctx.app.deps.now().getTime() - 3 * 3600_000).toISOString() }));
  const fastActive = await ok<{ id: number }>(
    A('POST', '/api/fasts', { client_id: '22222222-2222-4222-8222-222222222222', target_minutes: 720, preset: '12:12', notify: true }),
    201,
  );
  await ok(
    A('POST', '/api/photo-memory/learn', {
      items: [{ ai_name: `${MARK} riz`, ai_quantity_g: 100, name: `${MARK} risotto`, quantity_g: 150, per100: PER100_MEMORY }],
    }),
  );
  const memory = await ok<Array<{ id: number }>>(A('GET', '/api/photo-memory'));
  await ok(A('PUT', '/api/review/settings', { push_enabled: true, push_time: '07:45' }));
  // Phase 22 : A (pseudo) est amie de Carol ; demande en attente vers Dave ; groupe avec invitation de Carol ; défi
  // entre amis ; partage actif avec Carol (coach) ; article de liste de courses.
  const C = request(ctx.app, await createUserWithSession(ctx.app, { username: 'carol' }));
  const D = request(ctx.app, await createUserWithSession(ctx.app, { username: 'dave' }));
  await ok(A('PUT', '/api/social/profile', { pseudo: `${MARK}A` }));
  await ok(C('PUT', '/api/social/profile', { pseudo: 'Caro_l' }));
  await ok(D('PUT', '/api/social/profile', { pseudo: 'Davo' }));
  const carol = (await ok<{ result: { public_id: string } }>(A('POST', '/api/social/search', { pseudo: 'caro_l' }))).result.public_id;
  const dave = (await ok<{ result: { public_id: string } }>(A('POST', '/api/social/search', { pseudo: 'davo' }))).result.public_id;
  await ok(A('POST', '/api/social/requests', { public_id: carol }), 201);
  const incoming = await ok<{ incoming: Array<{ id: number }> }>(C('GET', '/api/social/friends'));
  await ok(C('POST', `/api/social/requests/${incoming.incoming[0]!.id}/accept`));
  const toDave = await ok<{ request: { id: number } }>(A('POST', '/api/social/requests', { public_id: dave }), 201);
  const group = await ok<{ id: number }>(A('POST', '/api/social/groups', { name: `${MARK} groupe` }), 201);
  await ok(A('POST', `/api/social/groups/${group.id}/invites`, { public_id: carol }), 201);
  const groupInvite = (await ok<Array<{ id: number }>>(C('GET', '/api/social/group-invites')))[0]!.id;
  const challenge = await ok<{ id: number }>(
    A('POST', '/api/social/challenges', {
      title: `${MARK} défi`, metric: 'workouts', target: 10, start_date: DATE, end_date: '2026-12-20', leaderboard: true, friends: [carol],
    }),
    201,
  );
  const share = await ok<{ id: number }>(A('POST', '/api/shares', { friend: carol, categories: ['weight', 'training'], expires_on: null }), 201);
  await ok(C('POST', `/api/shares/${share.id}/accept`));
  const shoppingItem = await ok<{ id: number }>(A('POST', '/api/shopping/items', { label: `${MARK} pain`, quantity: 1, unit: 'piece' }), 201);
  return {
    carol,
    dave,
    friendRequest: toDave.request.id,
    group: group.id,
    groupInvite,
    challenge: challenge.id,
    share: share.id,
    shoppingItem: shoppingItem.id,
    fast: fastDone.id,
    fastActive: fastActive.id,
    photoMemory: memory[0]!.id,
    weight: weight.id,
    measurement: measurement.id,
    food: food.id,
    recipeFood: recipe.food_id,
    entry: entry.id,
    water: water.id,
    mealFavorite: mealFavorite.id,
    recipe: recipe.id,
    exercise: exercise.id,
    template: template.id,
    program: program.id,
    workout: workoutId,
    set: setId,
    cardio: cardioId,
    reminder: reminder.id,
    passkey: 'cred-de-alice',
    session,
    user: uidA,
    invitation,
    inviteCode,
    donation,
    plan: plan.id,
    planRecipe: plan.recipes[0]!.id,
    shoppingKey: plan.shopping[0]!.key,
    slot: plan.slots[0]!.id,
    libraryRecipe: libraryRecipe.id,
    location: location.id,
    equipment: equipment.id,
    link: link.id,
    bloodPressure: bloodPressure.id,
    shortcutToken: shortcut.item.id,
    shortcutSecret: shortcut.token,
  };
}

const AISLES_KEYS = ['fruits_legumes', 'viandes_poissons', 'cremerie_oeufs', 'boulangerie', 'epicerie', 'conserves', 'surgeles', 'epices_condiments', 'boissons', 'autres'];

let SWISS_ID = 0;

/** Vue complète de A (réponses de lecture) : doit être identique avant et après les tentatives de B. */
async function snapshotOfA(): Promise<Record<string, unknown>> {
  const urls = [
    '/api/profile',
    '/api/support',
    '/api/weights',
    '/api/measurements',
    `/api/foods/${ids.food}`,
    `/api/foods/${ids.recipeFood}`,
    '/api/foods/favorites',
    '/api/foods/recent',
    `/api/diary/${DATE}`,
    `/api/diary/summary?from=2026-11-01&to=${DATE}`,
    '/api/meal-favorites',
    '/api/recipes',
    `/api/recipes/${ids.recipe}`,
    `/api/exercises/${ids.exercise}`,
    `/api/exercises/${ids.exercise}/last`,
    `/api/exercises/${ids.exercise}/progress`,
    `/api/exercises/${BENCH}/progress`,
    '/api/templates',
    `/api/templates/${ids.template}`,
    '/api/programs',
    `/api/programs/${ids.program}`,
    '/api/workouts',
    '/api/workouts/active',
    `/api/workouts/${ids.workout}`,
    '/api/records',
    '/api/cardio',
    '/api/cardio/stats',
    `/api/cardio/${ids.cardio}`,
    '/api/reminders',
    `/api/dashboard?date=${DATE}`,
    '/api/cycling',
    `/api/cycling/days?from=2026-11-25&to=${DATE}`,
    '/api/batch/plans',
    `/api/batch/plans/${ids.plan}`,
    '/api/batch/library',
    `/api/batch/slots?date=${DATE}`,
    '/api/batch/kitchen',
    '/api/coach/locations',
    `/api/coach/equipment?location_id=${ids.location}`,
    '/api/coach/links',
    '/api/coach/targets',
    `/api/coach/targets/${ids.exercise}`,
    `/api/exercises/${BENCH}/last?equipment_id=${ids.equipment}`,
    `/api/exercises/${BENCH}/progress?equipment_id=${ids.equipment}`,
    `/api/exercises/${BENCH}/history`,
    `/api/exercises/${BENCH}/history?equipment_id=${ids.equipment}`,
    '/api/fasts',
    '/api/photo-memory',
    '/api/review/settings',
    '/api/social/profile',
    '/api/social/friends',
    '/api/social/groups',
    `/api/social/groups/${ids.group}`,
    '/api/social/challenges',
    `/api/social/challenges/${ids.challenge}`,
    '/api/shares',
    `/api/shares/${ids.share}/views`,
    '/api/shopping/items',
    '/api/motivation',
    '/api/wellbeing/settings',
    `/api/wellbeing?from=2026-11-01&to=${DATE}`,
    `/api/blood-pressure?from=2026-11-01&to=${DATE}`,
    '/api/shortcut-tokens',
    `/api/report?from=2026-11-01&to=${DATE}&sections=weight,measurements,nutrition,training,cardio,wellbeing,vitals`,
  ];
  const out: Record<string, unknown> = {};
  for (const url of urls) {
    const res = await A('GET', url);
    expect(res.statusCode, `A GET ${url}`).toBe(200);
    out[url] = res.json();
  }
  const uid = userIdByName(ctx.db, 'alice');
  out.user = get(ctx.db, 'SELECT * FROM users WHERE id = ?', uid);
  out.invitations = all(ctx.db, 'SELECT * FROM invitations ORDER BY id');
  out.invite_codes = all(ctx.db, 'SELECT * FROM invite_codes ORDER BY id');
  out.email_tokens = all(ctx.db, 'SELECT * FROM email_tokens ORDER BY id');
  for (const t of ['passkeys', 'auth_sessions', 'push_subscriptions', 'scheduled_pushes', 'user_food_stats', 'user_program_state', 'workout_sets', 'ai_usage', 'batch_library', 'batch_plans', 'batch_slots', 'batch_shopping', 'batch_plan_recipes', 'batch_usage', 'gym_locations', 'gym_equipment', 'exercise_equipment_link', 'exercise_targets', 'fasts', 'photo_corrections', 'review_settings', 'social_profiles', 'blocks', 'group_members', 'challenge_participants', 'shopping_items', 'wellbeing_days', 'wellbeing_settings', 'blood_pressure', 'shortcut_tokens', 'water_entries', 'weights']) {
    out[t] = all(ctx.db, `SELECT * FROM ${t} WHERE user_id = ? ORDER BY 1, 2`, uid);
  }
  return out;
}

type Method = 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';
interface Attempt {
  url: (ids: Ids) => string;
  body?: (ids: Ids) => object;
}

/**
 * Matrice : toute route à paramètre d'identifiant, avec la ressource de A. B doit recevoir 404.
 * (HEAD est le doublon automatique de GET.)
 */
const MATRIX: Record<string, Attempt> = {
  'DELETE /api/weights/:id': { url: (i) => `/api/weights/${i.weight}` },
  'DELETE /api/measurements/:id': { url: (i) => `/api/measurements/${i.measurement}` },
  'GET /api/foods/:id': { url: (i) => `/api/foods/${i.food}` },
  'PUT /api/foods/:id': { url: (i) => `/api/foods/${i.food}`, body: () => ({ ...FOOD, name: 'Piraté' }) },
  'DELETE /api/foods/:id': { url: (i) => `/api/foods/${i.food}` },
  'POST /api/foods/:id/favorite': { url: (i) => `/api/foods/${i.food}/favorite`, body: () => ({ favorite: true }) },
  'PUT /api/diary/entries/:id': { url: (i) => `/api/diary/entries/${i.entry}`, body: () => ({ quantity_g: 1 }) },
  'DELETE /api/diary/entries/:id': { url: (i) => `/api/diary/entries/${i.entry}` },
  'DELETE /api/diary/water/:id': { url: (i) => `/api/diary/water/${i.water}` },
  'PUT /api/meal-favorites/:id': {
    url: (i) => `/api/meal-favorites/${i.mealFavorite}`,
    body: () => ({ name: 'Piraté', meal: null, items: [ITEM(null)] }),
  },
  'DELETE /api/meal-favorites/:id': { url: (i) => `/api/meal-favorites/${i.mealFavorite}` },
  'POST /api/meal-favorites/:id/log': { url: (i) => `/api/meal-favorites/${i.mealFavorite}/log`, body: () => ({ date: DATE, meal: 'dinner' }) },
  'GET /api/recipes/:id': { url: (i) => `/api/recipes/${i.recipe}` },
  'PUT /api/recipes/:id': { url: (i) => `/api/recipes/${i.recipe}`, body: () => ({ name: 'Piraté', servings: 1, items: [ITEM(null)] }) },
  'DELETE /api/recipes/:id': { url: (i) => `/api/recipes/${i.recipe}` },
  'GET /api/exercises/:id': { url: (i) => `/api/exercises/${i.exercise}` },
  'GET /api/exercises/:id/last': { url: (i) => `/api/exercises/${i.exercise}/last` },
  'GET /api/exercises/:id/progress': { url: (i) => `/api/exercises/${i.exercise}/progress` },
  'GET /api/exercises/:id/history': { url: (i) => `/api/exercises/${i.exercise}/history` },
  'GET /api/templates/:id': { url: (i) => `/api/templates/${i.template}` },
  'PUT /api/templates/:id': {
    url: (i) => `/api/templates/${i.template}`,
    body: () => ({ name: 'Piraté', notes: null, exercises: [{ exercise_id: BENCH, sets: 1, reps: '1', rest_s: 0 }] }),
  },
  'DELETE /api/templates/:id': { url: (i) => `/api/templates/${i.template}` },
  'GET /api/programs/:id': { url: (i) => `/api/programs/${i.program}` },
  'PUT /api/programs/:id': {
    url: (i) => `/api/programs/${i.program}`,
    body: () => ({
      name: 'Piraté',
      days_per_week: 1,
      level: 'beginner',
      goal: 'general',
      days: [{ name: 'X', exercises: [{ exercise_id: BENCH, sets: 1, reps: '1', rest_s: 0 }] }],
    }),
  },
  'DELETE /api/programs/:id': { url: (i) => `/api/programs/${i.program}` },
  'POST /api/programs/:id/duplicate': { url: (i) => `/api/programs/${i.program}/duplicate` },
  'POST /api/programs/:id/activate': { url: (i) => `/api/programs/${i.program}/activate` },
  'POST /api/programs/:id/deactivate': { url: (i) => `/api/programs/${i.program}/deactivate` },
  'GET /api/workouts/:id': { url: (i) => `/api/workouts/${i.workout}` },
  'PUT /api/workouts/:id': {
    url: (i) => `/api/workouts/${i.workout}`,
    body: (i) => workoutBody(i.workout, [{ exercise_id: BENCH, reps: 1, weight_kg: 1, id: i.set }], { name: 'Piraté', status: 'done' }),
  },
  'POST /api/workouts/:id/finish': { url: (i) => `/api/workouts/${i.workout}/finish` },
  'DELETE /api/workouts/:id': { url: (i) => `/api/workouts/${i.workout}` },
  'GET /api/cardio/:id': { url: (i) => `/api/cardio/${i.cardio}` },
  'PUT /api/cardio/:id': {
    url: (i) => `/api/cardio/${i.cardio}`,
    body: () => ({ activity: 'walk', started_at: '2026-12-01T09:00:00.000Z', duration_s: 60, notes: 'Piraté' }),
  },
  'DELETE /api/cardio/:id': { url: (i) => `/api/cardio/${i.cardio}` },
  'PUT /api/reminders/:id': { url: (i) => `/api/reminders/${i.reminder}`, body: () => ({ ...REMINDER, label: 'Piraté' }) },
  'DELETE /api/reminders/:id': { url: (i) => `/api/reminders/${i.reminder}` },
  // Phase 19 : jeûnes et mémoire des corrections photo d'autrui.
  'PUT /api/fasts/:id': { url: (i) => `/api/fasts/${i.fast}`, body: () => ({ target_minutes: 1080 }) },
  'POST /api/fasts/:id/end': { url: (i) => `/api/fasts/${i.fastActive}/end`, body: () => ({}) },
  'DELETE /api/fasts/:id': { url: (i) => `/api/fasts/${i.fast}` },
  'DELETE /api/photo-memory/:id': { url: (i) => `/api/photo-memory/${i.photoMemory}` },
  // Mon compte : passkeys et sessions d'autrui.
  'PATCH /api/account/passkeys/:id': { url: (i) => `/api/account/passkeys/${i.passkey}`, body: () => ({ name: 'Piraté' }) },
  'DELETE /api/account/passkeys/:id': { url: (i) => `/api/account/passkeys/${i.passkey}` },
  'DELETE /api/account/sessions/:id': { url: (i) => `/api/account/sessions/${i.session}` },
  // Administration : B (non admin) reçoit 404 sur toute route /api/admin/*.
  'PATCH /api/admin/users/:id': { url: (i) => `/api/admin/users/${i.user}`, body: () => ({ status: 'disabled' }) },
  'POST /api/admin/users/:id/reset': { url: (i) => `/api/admin/users/${i.user}/reset`, body: () => ({ remove_2fa: true }) },
  'DELETE /api/admin/users/:id': { url: (i) => `/api/admin/users/${i.user}` },
  'DELETE /api/admin/invitations/:id': { url: (i) => `/api/admin/invitations/${i.invitation}` },
  // Batch cooking.
  'GET /api/batch/plans/:id': { url: (i) => `/api/batch/plans/${i.plan}` },
  'DELETE /api/batch/plans/:id': { url: (i) => `/api/batch/plans/${i.plan}` },
  'POST /api/batch/plans/:id/recipes/:recipeId/replace': { url: (i) => `/api/batch/plans/${i.plan}/recipes/${i.planRecipe}/replace` },
  'PATCH /api/batch/plans/:id/shopping/:key': { url: (i) => `/api/batch/plans/${i.plan}/shopping/${i.shoppingKey}`, body: () => ({ checked: true }) },
  'POST /api/batch/slots/:slotId/log': { url: (i) => `/api/batch/slots/${i.slot}/log` },
  'POST /api/batch/slots/:slotId/skip': { url: (i) => `/api/batch/slots/${i.slot}/skip` },
  'DELETE /api/batch/library/:id': { url: (i) => `/api/batch/library/${i.libraryRecipe}` },
  // Super admin (phase 10) : B (simple utilisateur) reçoit 404 sur toute route /api/superadmin/*.
  'POST /api/superadmin/users/:id/supporter': { url: (i) => `/api/superadmin/users/${i.user}/supporter`, body: () => ({ months: 12 }) },
  'POST /api/superadmin/users/:id/reset-email': { url: (i) => `/api/superadmin/users/${i.user}/reset-email`, body: () => ({}) },
  'DELETE /api/superadmin/invite-codes/:id': { url: (i) => `/api/superadmin/invite-codes/${i.inviteCode}` },
  // Dons (phase 15) : routes du super admin (404 pour B) ; « Mon soutien » n'a pas de paramètre (listes ci-dessous).
  'POST /api/superadmin/users/:id/donations': {
    url: (i) => `/api/superadmin/users/${i.user}/donations`,
    body: () => ({ source: 'twint', amount_cents: 100, currency: 'CHF' }),
  },
  'POST /api/superadmin/donations/:id/cancel': { url: (i) => `/api/superadmin/donations/${i.donation}/cancel`, body: () => ({}) },
  'PUT /api/superadmin/donations/:id/user/:userId': { url: (i) => `/api/superadmin/donations/${i.donation}/user/${i.user}`, body: () => ({}) },
  // Coach (phase 11).
  'PUT /api/coach/locations/:id': { url: (i) => `/api/coach/locations/${i.location}`, body: () => ({ name: 'Piraté', is_default: true }) },
  'DELETE /api/coach/locations/:id': { url: (i) => `/api/coach/locations/${i.location}` },
  'PUT /api/coach/equipment/:id': {
    url: (i) => `/api/coach/equipment/${i.equipment}`,
    body: (i) => ({ location_id: i.location, name: 'Piraté', kind: 'machine', step_kg: 5, min_kg: 0, max_kg: 50 }),
  },
  'DELETE /api/coach/equipment/:id': { url: (i) => `/api/coach/equipment/${i.equipment}` },
  'DELETE /api/coach/links/:id': { url: (i) => `/api/coach/links/${i.link}` },
  // Paramètre = exercice personnel de A : inconnu pour B.
  'GET /api/coach/targets/:exerciseId': { url: (i) => `/api/coach/targets/${i.exercise}` },
  // Phase 22 — social : B n'est ni destinataire, ni ami, ni membre, ni participant, ni coach.
  'POST /api/social/requests/:id/accept': { url: (i) => `/api/social/requests/${i.friendRequest}/accept` },
  'POST /api/social/requests/:id/decline': { url: (i) => `/api/social/requests/${i.friendRequest}/decline` },
  'DELETE /api/social/requests/:id': { url: (i) => `/api/social/requests/${i.friendRequest}` },
  'DELETE /api/social/friends/:publicId': { url: (i) => `/api/social/friends/${i.carol}` },
  'DELETE /api/social/blocks/:publicId': { url: (i) => `/api/social/blocks/${i.carol}` },
  'GET /api/social/people/:publicId': { url: (i) => `/api/social/people/${i.carol}` },
  'GET /api/social/groups/:id': { url: (i) => `/api/social/groups/${i.group}` },
  'PATCH /api/social/groups/:id': { url: (i) => `/api/social/groups/${i.group}`, body: () => ({ name: 'Piraté' }) },
  'DELETE /api/social/groups/:id': { url: (i) => `/api/social/groups/${i.group}` },
  'POST /api/social/groups/:id/invites': { url: (i) => `/api/social/groups/${i.group}/invites`, body: (i) => ({ public_id: i.carol }) },
  'POST /api/social/groups/:id/leave': { url: (i) => `/api/social/groups/${i.group}/leave` },
  'DELETE /api/social/groups/:id/members/:publicId': { url: (i) => `/api/social/groups/${i.group}/members/${i.carol}` },
  'POST /api/social/group-invites/:id/accept': { url: (i) => `/api/social/group-invites/${i.groupInvite}/accept` },
  'POST /api/social/group-invites/:id/decline': { url: (i) => `/api/social/group-invites/${i.groupInvite}/decline` },
  'GET /api/social/challenges/:id': { url: (i) => `/api/social/challenges/${i.challenge}` },
  'DELETE /api/social/challenges/:id': { url: (i) => `/api/social/challenges/${i.challenge}` },
  'POST /api/social/challenges/:id/join': { url: (i) => `/api/social/challenges/${i.challenge}/join` },
  'POST /api/social/challenges/:id/leave': { url: (i) => `/api/social/challenges/${i.challenge}/leave` },
  // Partage : B n'est ni propriétaire ni coach ; les lectures partagées et toute écriture lui répondent 404.
  'PATCH /api/shares/:id': { url: (i) => `/api/shares/${i.share}`, body: () => ({ categories: ['nutrition'] }) },
  'DELETE /api/shares/:id': { url: (i) => `/api/shares/${i.share}` },
  'POST /api/shares/:id/revoke': { url: (i) => `/api/shares/${i.share}/revoke` },
  'GET /api/shares/:id/views': { url: (i) => `/api/shares/${i.share}/views` },
  'POST /api/shares/:id/accept': { url: (i) => `/api/shares/${i.share}/accept` },
  'POST /api/shares/:id/decline': { url: (i) => `/api/shares/${i.share}/decline` },
  'POST /api/shares/:id/end': { url: (i) => `/api/shares/${i.share}/end` },
  'GET /api/shared/:id': { url: (i) => `/api/shared/${i.share}` },
  'GET /api/shared/:id/training': { url: (i) => `/api/shared/${i.share}/training` },
  'GET /api/shared/:id/nutrition': { url: (i) => `/api/shared/${i.share}/nutrition` },
  'GET /api/shared/:id/weight': { url: (i) => `/api/shared/${i.share}/weight` },
  'GET /api/shared/:id/measurements': { url: (i) => `/api/shared/${i.share}/measurements` },
  'PATCH /api/shopping/items/:id': { url: (i) => `/api/shopping/items/${i.shoppingItem}`, body: () => ({ checked: true }) },
  'DELETE /api/shopping/items/:id': { url: (i) => `/api/shopping/items/${i.shoppingItem}` },
  'PUT /api/coach/targets/:exerciseId': { url: (i) => `/api/coach/targets/${i.exercise}`, body: () => ({ rep_min: 1, rep_max: 2, work_sets: 1 }) },
  'DELETE /api/coach/targets/:exerciseId': { url: (i) => `/api/coach/targets/${i.exercise}` },
  // Phase 21 : tension artérielle et jetons des Raccourcis.
  'DELETE /api/blood-pressure/:id': { url: (i) => `/api/blood-pressure/${i.bloodPressure}` },
  'DELETE /api/shortcut-tokens/:id': { url: (i) => `/api/shortcut-tokens/${i.shortcutToken}` },
};

/**
 * Routes à paramètre exclues de la matrice, avec justification (couvertes par des tests dédiés ci-dessous).
 */
const EXCLUDED: Record<string, string> = {
  // Paramètre = code-barres (pas un identifiant de ressource) : consulte le catalogue OFF partagé ; un aliment
  // personnel portant ce code n'est prioritaire que pour son propriétaire (test « code-barres »).
  'GET /api/foods/barcode/:code': 'catalogue partagé',
  // Paramètre = date : renvoie toujours le journal de l'utilisateur courant (test « listes de B »).
  'GET /api/diary/:date': 'journal de l’utilisateur courant',
  'GET /api/diary/:date/shortcuts': 'raccourcis du journal de l’utilisateur courant',
  // Routes publiques à jeton aléatoire de 256 bits (pas un identifiant énumérable) : tests dédiés (auth).
  'GET /api/invitations/:token': 'jeton d’invitation (public)',
  'GET /api/reset/:token': 'jeton de réinitialisation (public)',
};

beforeAll(async () => {
  // Web de recettes simulé (batch cooking) ; tout autre hôte (Open Food Facts…) est « injoignable ».
  const web = recipeWeb();
  const time = fakeTime();
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (!/^https:\/\/(www\.marmiton\.org|www\.swissmilk\.ch|assets\.afcdn\.com)\//.test(url)) throw new Error('réseau simulé');
    return web.fetch(input, init);
  }) as typeof globalThis.fetch;
  ctx = await makeApp(
    { anthropicApiKey: 'sk-test' },
    { claude, push: pushMock, fetch, dns: fakeDns(), batch: { sleep: time.sleep, monotonic: time.monotonic, seed: () => 7 } },
  );
  seedExercises(ctx.db);
  seedSwissFoods(ctx.db, '2026-11-01T00:00:00.000Z');
  seedPrograms(ctx.db, '2026-11-01T00:00:00.000Z');
  // Un aliment du catalogue partagé (base suisse).
  SWISS_ID = Number(
    ctx.db
      .prepare(
        `INSERT INTO foods (source, source_id, name, kcal, protein_g, carbs_g, fat_g, micros, created_at, updated_at)
         VALUES ('swiss', 'g-test', 'Pomme, crue', 52, 0.3, 14, 0.2, '{}', ?, ?)`,
      )
      .run(DATE, DATE).lastInsertRowid,
  );
  A = request(ctx.app, await createUserWithSession(ctx.app, { username: 'alice' }));
  // B est en mode sensible (réauthentifié) : le 404 vient bien du contrôle de propriété, pas de la réauthentification.
  bCookie = await createUserWithSession(ctx.app, { username: 'bob', reauth: true });
  B = request(ctx.app, bCookie);
  ids = await createResourcesOfA();
});

afterAll(async () => {
  await ctx.app.close();
});

describe('IDOR : B ne peut ni lire, ni modifier, ni supprimer les ressources de A', () => {
  it('garde-fou : chaque route à paramètre est couverte par la matrice (ou exclue explicitement)', async () => {
    await ctx.app.ready();
    const withParam = registeredRoutes(ctx.app)
      .filter((r) => r.path.includes(':') && r.method !== 'HEAD')
      .map((r) => `${r.method} ${r.path}`);
    expect(withParam.length).toBeGreaterThan(30);
    const uncovered = withParam.filter((k) => !(k in MATRIX) && !(k in EXCLUDED));
    expect(uncovered, 'routes à paramètre sans test IDOR').toEqual([]);
    // Pas d'entrée obsolète dans la matrice.
    expect(Object.keys(MATRIX).filter((k) => !withParam.includes(k))).toEqual([]);
  });

  it('chaque route à identifiant : 404 NOT_FOUND pour B, ressource de A inchangée', async () => {
    const before = await snapshotOfA();
    const callsBefore = claudeCalls;
    const failures: string[] = [];
    for (const [key, attempt] of Object.entries(MATRIX)) {
      const method = key.split(' ')[0] as Method;
      const res = await B(method, attempt.url(ids), attempt.body?.(ids));
      if (res.statusCode !== 404 || res.json<{ error: { code: string } }>().error.code !== 'NOT_FOUND') {
        failures.push(`${key} → ${res.statusCode} ${res.body.slice(0, 120)}`);
      }
      // HEAD (doublon de GET) aussi.
      if (method === 'GET') {
        const head = await ctx.app.inject({ method: 'HEAD', url: attempt.url(ids), cookies: { fw_session: bCookie } });
        if (head.statusCode !== 404) failures.push(`HEAD ${key} → ${head.statusCode}`);
      }
    }
    expect(failures).toEqual([]);
    expect(claudeCalls).toBe(callsBefore); // la traduction refusée n'a pas appelé l'IA
    expect(await snapshotOfA()).toEqual(before);
  });

  it('les listes, recherches, tableau de bord, records et résumés de B ne contiennent rien de A', async () => {
    const bodies: string[] = [];
    const getB = async <T>(url: string): Promise<T> => {
      const res = await B('GET', url);
      expect(res.statusCode, `B GET ${url}`).toBe(200);
      bodies.push(res.body);
      return res.json<T>();
    };
    // Préférences (phase 12) : celles de A (nom de repas marqué) ne sont jamais visibles pour B.
    const prefsA = await A('PUT', '/api/account/preferences', {
      locale: 'en',
      theme: 'dark',
      meals: [{ key: 'custom_1', label: `${MARK} repas`, enabled: true, share: 1 }],
    });
    expect(prefsA.statusCode).toBe(200);
    const prefsB = await getB<UserPreferences>('/api/account/preferences');
    expect(prefsB).toMatchObject({ locale: 'fr', theme: 'auto', timezone: 'Europe/Zurich' });
    expect((await getB<MeResponse>('/api/auth/me')).preferences).toEqual(prefsB);
    expect(await getB('/api/profile')).toEqual({ profile: null });
    expect((await getB<MeResponse>('/api/auth/me')).onboarded).toBe(false);
    expect(await getB('/api/weights')).toEqual([]);
    // Soutien (phase 15) : B ne voit ni les dons ni le statut de A (seulement les agrégats anonymes du mois).
    const supportB = await getB<{ donations: unknown[]; supporter_until: string | null; active: boolean }>('/api/support');
    expect(supportB).toMatchObject({ donations: [], supporter_until: null, active: false });
    expect(await getB('/api/measurements')).toEqual([]);
    expect(await getB('/api/foods/favorites')).toEqual([]);
    expect(await getB('/api/foods/recent')).toEqual([]);
    const search = await getB<FoodSearchResponse>(`/api/foods/search?q=${MARK}`);
    expect(search.items).toEqual([]);
    const pomme = await getB<FoodSearchResponse>('/api/foods/search?q=pomme');
    // Base suisse chargée (batch cooking) : le favori de A n'est jamais visible pour B.
    expect(pomme.items.find((f) => f.id === SWISS_ID)?.favorite).toBe(false);
    expect(pomme.items.every((f) => !f.favorite && f.source === 'swiss')).toBe(true);
    expect((await getB<Food>(`/api/foods/${SWISS_ID}`)).favorite).toBe(false);
    const day = await getB<{ entries: unknown[]; water: unknown[]; totals: { kcal: number; water_ml: number }; targets: unknown }>(
      `/api/diary/${DATE}`,
    );
    expect(day).toMatchObject({ entries: [], water: [], targets: null, totals: { kcal: 0, water_ml: 0 } });
    expect(await getB(`/api/diary/summary?from=2026-11-01&to=${DATE}`)).toEqual([]);
    expect(await getB('/api/meal-favorites')).toEqual([]);
    expect(await getB('/api/recipes')).toEqual([]);
    expect(await getB('/api/templates')).toEqual([]);
    expect(await getB('/api/workouts')).toEqual([]);
    expect(await getB('/api/workouts/active')).toBeNull();
    expect(await getB('/api/records')).toEqual([]);
    expect(await getB('/api/cardio')).toEqual([]);
    expect((await getB<{ records: unknown[]; progress: unknown[] }>('/api/cardio/stats')).records).toEqual([]);
    expect(await getB('/api/reminders')).toEqual([]);
    // Phase 19 : ni jeûnes, ni corrections photo, ni réglage du bilan de A ; B ne peut pas effacer la mémoire de A.
    expect(await getB('/api/fasts')).toMatchObject({ active: null, history: [], streak_days: 0, completed_count: 0 });
    expect(await getB('/api/photo-memory')).toEqual([]);
    expect(await getB('/api/review/settings')).toEqual({ push_enabled: false, push_time: '08:30' });
    expect((await B('DELETE', '/api/photo-memory')).statusCode).toBe(204);
    expect((await A('GET', '/api/photo-memory')).json<unknown[]>()).toHaveLength(1);
    // Phase 22 : aucune relation, aucun groupe, défi, partage ni article de A ; profil social vierge.
    expect(await getB('/api/social/profile')).toEqual({ pseudo: null, discoverable: true, show_workouts: true });
    expect(await getB('/api/social/friends')).toEqual({ friends: [], incoming: [], outgoing: [], blocked: [] });
    expect(await getB('/api/social/groups')).toEqual([]);
    expect(await getB('/api/social/group-invites')).toEqual([]);
    expect(await getB('/api/social/challenges')).toEqual([]);
    expect(await getB('/api/shares')).toEqual({ given: [], received: [] });
    expect(await getB('/api/shopping/items')).toEqual([]);
    expect(await getB('/api/batch/plans')).toEqual([]);
    expect(await getB('/api/batch/library')).toEqual([]);
    expect(await getB(`/api/batch/slots?date=${DATE}`)).toEqual([]);
    expect((await getB<{ aisle_order: string[] }>('/api/batch/kitchen')).aisle_order).toEqual(AISLES_KEYS);
    expect(await getB('/api/account/passkeys')).toEqual([]);
    const sessions = await getB<Array<{ id: string; current: boolean }>>('/api/account/sessions');
    expect(sessions.map((x) => x.current)).toEqual([true]);
    expect(sessions[0]!.id).not.toBe(ids.session);
    await getB('/api/account/audit');
    await getB('/api/account');
    expect(await getB(`/api/exercises?q=${MARK}`)).toEqual([]);
    const allEx = await getB<ExerciseSummary[]>('/api/exercises?limit=200&category=strength&q=curl');
    expect(allEx.some((e) => e.custom)).toBe(false);
    expect(await getB(`/api/exercises/${BENCH}/last`)).toBeNull();
    expect(await getB<ExerciseProgress>(`/api/exercises/${BENCH}/progress`)).toEqual({ exercise_id: BENCH, sessions: [], records: null });
    expect(await getB(`/api/exercises/${BENCH}/history`)).toEqual({ exercise_id: BENCH, equipment_id: null, sessions: [], next_before: null });
    const programs = await getB<Program[]>('/api/programs');
    expect(programs.every((p) => p.source === 'builtin' && !p.active && p.next_day_index === 0)).toBe(true);
    const dash = await getB<Dashboard>(`/api/dashboard?date=${DATE}`);
    expect(dash).toMatchObject({
      targets: null,
      latest_weight: null,
      weight_trend_7d_kg: null,
      active_workout: null,
      next_program_day: null,
      workouts_this_week: 0,
      training_day: false,
      cardio: { sessions: [], duration_s: 0, distance_m: 0, energy_kcal: 0, added_to_target_kcal: 0 },
    });
    expect(dash.totals.kcal).toBe(0);
    expect(dash.day_plan).toMatchObject({ type: 'rest', source: 'none', cycling: false, targets: null });
    expect(dash.training_day).toBe(false);
    // Phase 18 : ni le réglage ni le type de jour choisi par A ne sont visibles ou appliqués pour B.
    const cyclingB = await getB<{ settings: { enabled: boolean; gap_kcal: number }; plan: unknown }>('/api/cycling');
    expect(cyclingB).toMatchObject({ settings: { enabled: false, gap_kcal: 400 }, plan: null, program_days_per_week: null });
    const daysB = await getB<Array<{ type: string; source: string }>>(`/api/cycling/days?from=${DATE}&to=${DATE}`);
    expect(daysB).toEqual([{ date: DATE, type: 'rest', source: 'none', detected: 'rest', cycling: false, targets: null }]);
    for (const b of bodies) expect(b).not.toContain(MARK);
  });

  it('références croisées refusées : aliment, exercice, série, programme de A', async () => {
    // Journal / repas favori avec l'aliment personnel de A.
    expect((await B('POST', '/api/diary/entries', { date: DATE, meal: 'lunch', quantity_g: 10, food_id: ids.food, origin: 'search' })).statusCode).toBe(404);
    const batch = await B('POST', '/api/diary/entries/batch', {
      entries: [{ date: DATE, meal: 'lunch', quantity_g: 10, food_id: ids.recipeFood, origin: 'recipe' }],
    });
    expect(batch.statusCode).toBe(404);
    const fav = await ok<MealFavorite>(B('POST', '/api/meal-favorites', { name: 'B repas', items: [ITEM(ids.food)] }), 201);
    expect(fav.items[0]!.food_id).toBeNull();
    const recipe = await ok<Recipe>(B('POST', '/api/recipes', { name: 'B soupe', servings: 1, items: [ITEM(ids.food)] }), 201);
    expect(recipe.items[0]!.food_id).toBeNull();
    // Exercice personnel de A : inconnu pour B (modèle, programme, séance).
    const tpl = await B('POST', '/api/templates', { name: 'B', exercises: [{ exercise_id: ids.exercise, sets: 1, reps: '1', rest_s: 0 }] });
    expect(tpl.statusCode).toBe(400);
    const prog = await B('POST', '/api/programs', {
      name: 'B',
      days_per_week: 1,
      level: 'beginner',
      goal: 'general',
      days: [{ name: 'X', exercises: [{ exercise_id: ids.exercise, sets: 1, reps: '1', rest_s: 0 }] }],
    });
    expect(prog.statusCode).toBe(400);
    const w1 = randomUUID();
    expect((await B('PUT', `/api/workouts/${w1}`, workoutBody(w1, [{ exercise_id: ids.exercise, reps: 1, weight_kg: 1 }]))).statusCode).toBe(400);
    // Nouvelle séance de B réutilisant l'identifiant d'une série de A : 404, série de A intacte.
    const setBefore = get(ctx.db, 'SELECT * FROM workout_sets WHERE id = ?', ids.set);
    const w2 = randomUUID();
    const steal = await B('PUT', `/api/workouts/${w2}`, workoutBody(w2, [{ exercise_id: BENCH, reps: 1, weight_kg: 1, id: ids.set }]));
    expect(steal.statusCode).toBe(404);
    expect(get(ctx.db, 'SELECT * FROM workout_sets WHERE id = ?', ids.set)).toEqual(setBefore);
    expect(get(ctx.db, 'SELECT id FROM workouts WHERE id = ?', w2)).toBeUndefined();
    // Séance de B rattachée au programme de A : la fin de séance ne touche pas à l'état de A.
    const stateBefore = all(ctx.db, 'SELECT * FROM user_program_state ORDER BY user_id, program_id');
    const w3 = randomUUID();
    await ok(B('PUT', `/api/workouts/${w3}`, workoutBody(w3, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }], { program_id: ids.program })));
    await ok(B('POST', `/api/workouts/${w3}/finish`));
    expect(all(ctx.db, 'SELECT * FROM user_program_state ORDER BY user_id, program_id')).toEqual(stateBefore);
    // Records et dernière performance de A non affectés par la séance de B, et inversement.
    const bLast = await ok<{ sets: Array<{ weight_kg: number }> }>(B('GET', `/api/exercises/${BENCH}/last`));
    expect(bLast.sets.map((s) => s.weight_kg)).toEqual([50]);
    const aLast = await ok<{ sets: Array<{ weight_kg: number }> }>(A('GET', `/api/exercises/${BENCH}/last`));
    expect(aLast.sets.map((s) => s.weight_kg)).toEqual([80]);
  });

  it('modifier un aliment du catalogue crée une copie personnelle invisible pour les autres', async () => {
    const copy = await ok<Food>(B('PUT', `/api/foods/${SWISS_ID}`, { ...FOOD, name: 'Pomme de Bob', barcode: null }));
    expect(copy.id).not.toBe(SWISS_ID);
    expect(copy.source).toBe('custom');
    expect((await A('GET', `/api/foods/${copy.id}`)).statusCode).toBe(404);
    expect((await ok<Food>(A('GET', `/api/foods/${SWISS_ID}`))).name).toBe('Pomme, crue');
    const aSearch = await ok<FoodSearchResponse>(A('GET', '/api/foods/search?q=pomme'));
    expect(aSearch.items.map((f) => f.id)).not.toContain(copy.id);
  });

  it('code-barres : l’aliment personnel de A portant ce code n’est jamais renvoyé à B', async () => {
    const res = await B('GET', `/api/foods/barcode/${FOOD.barcode}`);
    // fetch de test interdit → Open Food Facts « injoignable » ; surtout pas l'aliment de A.
    expect(res.statusCode).toBe(503);
    expect(res.body).not.toContain(MARK);
    expect((await ok<Food>(A('GET', `/api/foods/barcode/${FOOD.barcode}`))).id).toBe(ids.food);
  });

  it('push : abonnements, minuteur et rappels propres à chaque utilisateur', async () => {
    // B n'a aucun appareil : la notification de test n'atteint pas ceux de A.
    sent.length = 0;
    const test = await B('POST', '/api/push/test');
    expect(test.statusCode).toBe(503);
    expect(sent).toEqual([]);
    // B ne peut ni désabonner l'appareil de A ni annuler son minuteur.
    expect((await B('POST', '/api/push/unsubscribe', { endpoint: APPLE })).statusCode).toBe(204);
    expect((await B('DELETE', '/api/push/rest-timer')).statusCode).toBe(204);
    const uidA = userIdByName(ctx.db, 'alice');
    expect(all(ctx.db, 'SELECT endpoint FROM push_subscriptions WHERE user_id = ?', uidA)).toEqual([{ endpoint: APPLE }]);
    expect(all(ctx.db, 'SELECT kind FROM scheduled_pushes WHERE user_id = ?', uidA)).toEqual([{ kind: 'rest_timer' }]);
    // Minuteur de B : remplace le sien, pas celui de A.
    await ok(B('POST', '/api/push/subscribe', { endpoint: FCM, keys: KEYS }), 201);
    await ok(B('POST', '/api/push/rest-timer', { seconds: 30 }));
    expect(all(ctx.db, 'SELECT user_id FROM scheduled_pushes ORDER BY user_id').length).toBe(2);
    // Planificateur : chaque notification ne part que vers les appareils de son propriétaire.
    await tick({ db: ctx.db, push: pushMock, tz: ctx.config.tz }, new Date(ctx.clock.now.getTime() + 61_000));
    expect(sent.sort()).toEqual([APPLE, FCM].sort());
    sent.length = 0;
    await tick({ db: ctx.db, push: pushMock, tz: ctx.config.tz }, new Date('2026-12-01T17:00:30Z')); // 18:00 à Zurich
    expect(sent).toEqual([APPLE]); // rappel de A uniquement
    // Un abonnement réenregistré par B (même navigateur, changement de compte) passe à B.
    await ok(B('POST', '/api/push/subscribe', { endpoint: APPLE, keys: KEYS }), 201);
    expect(get(ctx.db, 'SELECT user_id FROM push_subscriptions WHERE endpoint = ?', APPLE)).toEqual({
      user_id: userIdByName(ctx.db, 'bob'),
    });
  });

  it('coach : lieu, équipement et fourchettes de A inutilisables et invisibles pour B', async () => {
    const before = await snapshotOfA();
    const status = async (method: Method, url: string, body?: object) => (await B(method, url, body)).statusCode;
    // Paramètres de requête et corps portant le lieu / l'équipement de A → 404.
    expect(await status('GET', `/api/coach/equipment?location_id=${ids.location}`)).toBe(404);
    expect(await status('GET', `/api/coach/links?location_id=${ids.location}`)).toBe(404);
    expect(await status('POST', '/api/coach/equipment', { location_id: ids.location, name: 'B', kind: 'kettlebells', weights_kg: [8] })).toBe(404);
    expect(await status('POST', '/api/coach/links', { exercise_id: BENCH, equipment_id: ids.equipment })).toBe(404);
    expect(await status('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&location_id=${ids.location}`)).toBe(404);
    expect(await status('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&equipment_ids=${ids.equipment}`)).toBe(404);
    expect(await status('GET', `/api/coach/suggestions?exercise_ids=${ids.exercise}`)).toBe(400);
    expect(await status('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&template_id=${ids.template}`)).toBe(404);
    expect(await status('GET', `/api/coach/suggestions?exercise_ids=${BENCH}&program_id=${ids.program}`)).toBe(404);
    expect(await status('POST', '/api/coach/session', { minutes: 45, location_id: ids.location, avoid_muscles: [] })).toBe(404);
    expect(await status('GET', `/api/exercises/${BENCH}/last?equipment_id=${ids.equipment}`)).toBe(404);
    expect(await status('GET', `/api/exercises/${BENCH}/progress?equipment_id=${ids.equipment}`)).toBe(404);
    expect(await status('GET', `/api/exercises/${BENCH}/history?equipment_id=${ids.equipment}`)).toBe(404);
    const w = randomUUID();
    const withLocation = { ...workoutBody(w, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }]), location_id: ids.location };
    expect(await status('PUT', `/api/workouts/${w}`, withLocation)).toBe(404);
    const withEquipment = workoutBody(w, [{ exercise_id: BENCH, reps: 5, weight_kg: 50 }]);
    (withEquipment.sets[0] as { equipment_id?: number }).equipment_id = ids.equipment;
    expect(await status('PUT', `/api/workouts/${w}`, withEquipment)).toBe(404);
    expect(get(ctx.db, 'SELECT id FROM workouts WHERE id = ?', w)).toBeUndefined();
    // Vues de B : son propre lieu « Salle » vide, aucun lien ni réglage, rien de A.
    const bodies: string[] = [];
    const getB = async <T>(url: string): Promise<T> => {
      const res = await B('GET', url);
      expect(res.statusCode, url).toBe(200);
      bodies.push(res.body);
      return res.json<T>();
    };
    const locations = await getB<GymLocation[]>('/api/coach/locations');
    expect(locations.map((l) => [l.name, l.is_default, l.equipment.length])).toEqual([['Salle', true, 0]]);
    expect(await getB('/api/coach/equipment')).toEqual([]);
    expect(await getB('/api/coach/links')).toEqual([]);
    expect(await getB('/api/coach/targets')).toEqual([]);
    const sugg = await getB<CoachSuggestion[]>(`/api/coach/suggestions?exercise_ids=${BENCH}`);
    // Historique de B seulement (5 × 50 kg d'un test précédent), jamais les 80 kg de A ni son équipement.
    expect(sugg[0]).toMatchObject({ equipment_id: null, previous_weight_kg: 50, default_steps: true });
    const session = await B('POST', '/api/coach/session', { minutes: 45, avoid_muscles: [] });
    expect(session.statusCode).toBe(200);
    bodies.push(session.body);
    for (const b of bodies) expect(b).not.toContain(MARK);
    expect(await snapshotOfA()).toEqual(before);
  });

  it('santé et données (phase 21) : bien-être, tension, rapport, export et jetons de A invisibles pour B', async () => {
    const before = await snapshotOfA();
    const bodies: string[] = [];
    const getB = async <T>(url: string): Promise<T> => {
      const res = await B('GET', url);
      expect(res.statusCode, url).toBe(200);
      bodies.push(res.body);
      return res.json<T>();
    };
    expect(await getB('/api/wellbeing/settings')).toEqual({ enabled: true, vitals_enabled: false, today_card: false });
    expect(await getB(`/api/wellbeing?from=2026-11-01&to=${DATE}`)).toEqual([]);
    expect(await getB(`/api/blood-pressure?from=2026-11-01&to=${DATE}`)).toEqual([]);
    expect(await getB('/api/shortcut-tokens')).toEqual([]);
    const report = await getB<{ weight: { entries: unknown[] }; vitals: { readings: unknown[] }; wellbeing: { days: number }; cardio: { sessions: number }; training: { sessions: number } }>(
      `/api/report?from=2026-11-01&to=${DATE}&sections=weight,measurements,nutrition,training,cardio,wellbeing,vitals`,
    );
    expect(report.weight.entries).toEqual([]);
    expect(report.vitals.readings).toEqual([]);
    expect(report.wellbeing.days).toBe(0);
    expect(report.cardio.sessions).toBe(0);
    // Export CSV de B (mode sensible) : en-têtes seulement, rien de A.
    for (const domain of ['diary', 'weights', 'measurements', 'workouts', 'cardio', 'wellbeing', 'blood_pressure']) {
      const res = await B('GET', `/api/data/export?domain=${domain}&from=2026-01-01&to=${DATE}`);
      expect(res.statusCode, domain).toBe(200);
      // Séances : celles de B (tests précédents) seulement ; ailleurs, en-têtes seulement.
      if (domain !== 'workouts') expect(res.body.trim().split('\r\n'), domain).toHaveLength(1);
      bodies.push(res.body);
    }
    // Import par B : écrit chez B seulement, jamais chez A (même date que la pesée de A).
    const imp = await B('POST', '/api/data/import', { source: 'csv', kind: 'weights', content: 'date;weight_kg\n2026-11-30;80', mode: 'replace' });
    expect(imp.statusCode, imp.body).toBe(200);
    expect(imp.json<{ imported: number; replaced: number }>()).toMatchObject({ imported: 1, replaced: 0 });
    // Un `user_id` glissé dans un JSON importé est ignoré.
    const uidA = userIdByName(ctx.db, 'alice');
    const json = JSON.stringify({ format: 'fitwebapp-import', version: 1, weights: [{ date: '2026-11-29', weight_kg: 81, user_id: uidA }] });
    expect((await B('POST', '/api/data/import', { source: 'json', content: json })).statusCode).toBe(200);
    expect(get(ctx.db, 'SELECT COUNT(*) AS n FROM weights WHERE user_id = ? AND date = ?', uidA, '2026-11-29')).toEqual({ n: 0 });
    for (const b of bodies) expect(b).not.toContain(MARK);
    expect(await snapshotOfA()).toEqual(before);
  });

  it('jeton de Raccourci de A : écrit toujours chez A, jamais chez B ; inutilisable sur les autres routes', async () => {
    const uidA = userIdByName(ctx.db, 'alice');
    const uidB = userIdByName(ctx.db, 'bob');
    const bearer = { authorization: `Bearer ${ids.shortcutSecret}` };
    const waterOf = (uid: number) => get<{ n: number }>(ctx.db, 'SELECT COUNT(*) AS n FROM water_entries WHERE user_id = ?', uid)!.n;
    const [a0, b0] = [waterOf(uidA), waterOf(uidB)];
    // Cookie de B + jeton de A : le cookie est ignoré, l'eau va chez A (propriétaire du jeton).
    const res = await ctx.app.inject({ method: 'POST', url: '/api/shortcuts/water', headers: bearer, cookies: { fw_session: bCookie }, payload: { ml: 250 } });
    expect(res.statusCode, res.body).toBe(200);
    expect([waterOf(uidA), waterOf(uidB)]).toEqual([a0 + 1, b0]);
    // Un `user_id` dans le corps est refusé (schéma strict).
    const forged = await ctx.app.inject({ method: 'POST', url: '/api/shortcuts/water', headers: bearer, payload: { ml: 250, user_id: uidB } });
    expect(forged.statusCode).toBe(400);
    // Le jeton n'ouvre aucune route de session (lecture comprise).
    for (const url of [
      '/api/weights',
      '/api/wellbeing',
      '/api/blood-pressure',
      '/api/auth/me',
      '/api/shortcut-tokens',
      `/api/diary/${DATE}`,
      '/api/account/export',
      '/api/data/export?domain=weights',
      '/api/report?from=2026-11-01&to=2026-11-30&sections=weight',
      '/api/admin/users',
      '/api/admin/audit',
    ]) {
      expect((await ctx.app.inject({ method: 'GET', url, headers: bearer })).statusCode, url).toBe(401);
    }
    expect((await ctx.app.inject({ method: 'POST', url: '/api/diary/water', headers: bearer, payload: { date: DATE, ml: 100 } })).statusCode).toBe(401);
    // Ni création de jeton, ni import, ni écriture de session avec le jeton seul.
    for (const [url, payload] of [
      ['/api/shortcut-tokens', { name: 'x', scopes: ['water:write'], expires_days: 30 }],
      ['/api/data/import', { source: 'csv', kind: 'weights', content: 'date;weight_kg\n2026-11-30;80' }],
      ['/api/blood-pressure', { measured_at: '2026-11-30T08:00:00Z', systolic: 120, diastolic: 80 }],
    ] as const) {
      expect((await ctx.app.inject({ method: 'POST', url, headers: bearer, payload })).statusCode, url).toBe(401);
    }
    // B ne peut pas révoquer le jeton de A ; le jeton reste valable.
    expect((await B('DELETE', `/api/shortcut-tokens/${ids.shortcutToken}`)).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: 'POST', url: '/api/shortcuts/steps', headers: bearer, payload: { steps: 5000 } })).statusCode).toBe(200);
    expect(get(ctx.db, 'SELECT steps FROM wellbeing_days WHERE user_id = ? AND date = ?', uidB, DATE)).toBeUndefined();
  });

  it('traduction IA retirée : aucune route /translate ; le journal IA reste par utilisateur', async () => {
    expect((await B('POST', `/api/exercises/${BENCH}/translate`)).statusCode).toBe(404);
    expect(claudeCalls).toBe(0);
  });
});
