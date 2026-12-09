/**
 * Coach de musculation (docs/COACH.md) : dépôt des lieux / équipements / liens / fourchettes, historique
 * comparable (même exercice et même équipement, repli : même exercice), suggestions et séance proposée.
 * Toute la logique de progression et de composition vient de shared/coach.ts (pure, sans IA).
 */
import { randomUUID } from 'node:crypto';
import {
  adaptProgramDay,
  catalogEquipmentFor,
  composeSession,
  defaultLoadSource,
  defaultRepRange,
  DEFAULT_WORK_SETS,
  movementPattern,
  parseDurationRange,
  parseRepRange,
  pickEquipment,
  suggestNext,
  type CoachCandidate,
  type CoachHistorySession,
  type CoachTarget,
  type ComposeInput,
  type DurationRange,
} from '../../../shared/coach';
import { COACH_EQUIPMENT_NONE } from '../../../shared/types';
import { warmupPlan } from '../../../shared/warmup';
import type {
  AppLocale,
  CoachSessionRequest,
  CoachSessionResponse,
  CoachSuggestion,
  ExerciseEquipmentLink,
  ExerciseLevel,
  ExerciseTarget,
  GymEquipment,
  GymEquipmentConfig,
  GymEquipmentKind,
  GymLocation,
  ProgramDay,
  TemplateExercise,
  TrainingGoal,
  WorkoutSet,
} from '../../../shared/types';
import { all, get, run, transaction, type Db } from '../db/index';
import { notFound } from '../errors';
import { COACH_STAPLES } from '../seed/coachStaples';
import { BUILTIN_PROGRAMS } from '../seed/programs';
import { localDate } from './dates';
import { displayName, parseStringArray, rowToSummary, type ExerciseRow } from './exercises';
import { userLocale } from './preferences';
import { getProgramRow, localizeProgramTexts, nextProgramDay, parseDays } from './programs';

// ───────────── Lieux ─────────────

interface LocationRow {
  id: number;
  user_id: number;
  name: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

interface EquipmentRow {
  id: number;
  user_id: number;
  location_id: number;
  kind: GymEquipmentKind;
  name: string;
  settings: string;
  created_at: string;
  updated_at: string;
}

interface LinkRow {
  id: number;
  user_id: number;
  exercise_id: string;
  equipment_id: number;
  location_id: number;
  created_at: string;
}

/** Nom du lieu créé automatiquement à la première utilisation. */
export const DEFAULT_LOCATION_NAME = 'Salle';
/** Nom du lieu créé par défaut, dans la langue de l'utilisateur (modifiable ensuite). */
export const DEFAULT_LOCATION_NAMES: Readonly<Record<AppLocale, string>> = { fr: DEFAULT_LOCATION_NAME, de: 'Fitnesscenter', it: 'Palestra', en: 'Gym' };
/** Nom d'une séance proposée par le coach hors programme, selon la langue de l'utilisateur. */
const COACH_SESSION_NAME: Readonly<Record<AppLocale, string>> = {
  fr: 'Séance du coach',
  de: 'Einheit vom Coach',
  it: 'Seduta del coach',
  en: 'Coach session',
};
export const MAX_LOCATIONS = 20;
export const MAX_EQUIPMENT = 200;

export const locationNotFound = () => notFound('Lieu introuvable.');
export const equipmentNotFound = () => notFound('Équipement introuvable.');

/** Crée le lieu « Salle » par défaut si l'utilisateur n'a encore aucun lieu ; renvoie l'id du lieu par défaut. */
export function ensureDefaultLocation(db: Db, userId: number, nowIso: string): number {
  return transaction(db, () => {
    const def = get<{ id: number }>(db, 'SELECT id FROM gym_locations WHERE user_id = ? AND is_default = 1', userId);
    if (def) return def.id;
    const first = get<{ id: number }>(db, 'SELECT id FROM gym_locations WHERE user_id = ? ORDER BY id LIMIT 1', userId);
    if (first) {
      run(db, 'UPDATE gym_locations SET is_default = 1 WHERE id = ? AND user_id = ?', first.id, userId);
      return first.id;
    }
    return run(
      db,
      'INSERT INTO gym_locations (user_id, name, is_default, created_at, updated_at) VALUES (?, ?, 1, ?, ?)',
      userId,
      DEFAULT_LOCATION_NAMES[userLocale(db, userId)],
      nowIso,
      nowIso,
    ).lastInsertRowid;
  });
}

export function getLocationRow(db: Db, userId: number, id: number): LocationRow | undefined {
  return get<LocationRow>(db, 'SELECT * FROM gym_locations WHERE id = ? AND user_id = ?', id, userId);
}

export function requireLocation(db: Db, userId: number, id: number): LocationRow {
  const row = getLocationRow(db, userId, id);
  if (!row) throw locationNotFound();
  return row;
}

export function listLocations(db: Db, userId: number, nowIso: string): GymLocation[] {
  ensureDefaultLocation(db, userId, nowIso);
  const rows = all<LocationRow>(db, 'SELECT * FROM gym_locations WHERE user_id = ? ORDER BY is_default DESC, id', userId);
  const equipment = listEquipment(db, userId);
  return rows.map((r) => rowToLocation(r, equipment.filter((e) => e.location_id === r.id)));
}

export function loadLocation(db: Db, userId: number, id: number): GymLocation {
  const row = requireLocation(db, userId, id);
  return rowToLocation(row, listEquipment(db, userId, id));
}

const rowToLocation = (r: LocationRow, equipment: GymEquipment[]): GymLocation => ({
  id: r.id,
  name: r.name,
  is_default: r.is_default === 1,
  equipment,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

/** Rend un lieu « par défaut » (un seul par utilisateur). */
export function setDefaultLocation(db: Db, userId: number, id: number, nowIso: string): void {
  transaction(db, () => {
    run(db, 'UPDATE gym_locations SET is_default = 0, updated_at = ? WHERE user_id = ? AND is_default = 1 AND id <> ?', nowIso, userId, id);
    run(db, 'UPDATE gym_locations SET is_default = 1, updated_at = ? WHERE user_id = ? AND id = ?', nowIso, userId, id);
  });
}

// ───────────── Équipements ─────────────

/** Réglages stockés (JSON sans `kind`) → configuration typée ; valeurs manquantes remplacées par des défauts sûrs. */
export function equipmentConfig(kind: GymEquipmentKind, settingsJson: string): GymEquipmentConfig {
  let s: Record<string, unknown> = {};
  try {
    const v = JSON.parse(settingsJson) as unknown;
    if (v && typeof v === 'object' && !Array.isArray(v)) s = v as Record<string, unknown>;
  } catch {
    s = {};
  }
  const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number' && x >= 0) : []);
  const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const plates = (v: unknown) =>
    Array.isArray(v)
      ? v.flatMap((p) => {
          const o = p as { kg?: unknown; pairs?: unknown };
          return typeof o?.kg === 'number' && typeof o.pairs === 'number' ? [{ kg: o.kg, pairs: o.pairs }] : [];
        })
      : [];
  switch (kind) {
    case 'dumbbells':
      return s.mode === 'adjustable'
        ? { kind, mode: 'adjustable', handle_kg: num(s.handle_kg, 0), plates_kg: plates(s.plates_kg) }
        : { kind, mode: 'fixed', weights_kg: nums(s.weights_kg) };
    case 'barbell':
      return { kind, bar_kg: num(s.bar_kg, 20), plates_kg: plates(s.plates_kg) };
    case 'machine': {
      const micro = typeof s.micro_kg === 'number' && s.micro_kg > 0 ? s.micro_kg : null;
      return { kind, step_kg: num(s.step_kg, 5), min_kg: num(s.min_kg, 0), max_kg: num(s.max_kg, 100), micro_kg: micro };
    }
    case 'kettlebells':
      return { kind, weights_kg: nums(s.weights_kg) };
    case 'bands':
      return { kind, levels: Array.isArray(s.levels) ? s.levels.filter((x): x is string => typeof x === 'string') : [] };
    case 'bodyweight':
      return { kind, added_weights_kg: nums(s.added_weights_kg) };
  }
}

/** Configuration → JSON stocké (sans `kind`). */
export function settingsJson(config: GymEquipmentConfig): string {
  const { kind: _kind, ...rest } = config;
  return JSON.stringify(rest);
}

function rowToEquipment(r: EquipmentRow, exerciseIds: string[]): GymEquipment {
  return {
    ...equipmentConfig(r.kind, r.settings),
    id: r.id,
    location_id: r.location_id,
    name: r.name,
    exercise_ids: exerciseIds,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

export function listEquipment(db: Db, userId: number, locationId?: number): GymEquipment[] {
  const rows = all<EquipmentRow>(
    db,
    `SELECT * FROM gym_equipment WHERE user_id = ? ${locationId !== undefined ? 'AND location_id = ?' : ''} ORDER BY location_id, id`,
    userId,
    ...(locationId !== undefined ? [locationId] : []),
  );
  const links = all<{ equipment_id: number; exercise_id: string }>(
    db,
    'SELECT equipment_id, exercise_id FROM exercise_equipment_link WHERE user_id = ? ORDER BY exercise_id',
    userId,
  );
  return rows.map((r) => rowToEquipment(r, links.filter((l) => l.equipment_id === r.id).map((l) => l.exercise_id)));
}

export function getEquipmentRow(db: Db, userId: number, id: number): EquipmentRow | undefined {
  return get<EquipmentRow>(db, 'SELECT * FROM gym_equipment WHERE id = ? AND user_id = ?', id, userId);
}

export function requireEquipment(db: Db, userId: number, id: number): EquipmentRow {
  const row = getEquipmentRow(db, userId, id);
  if (!row) throw equipmentNotFound();
  return row;
}

export function loadEquipment(db: Db, userId: number, id: number): GymEquipment {
  const row = requireEquipment(db, userId, id);
  const links = all<{ exercise_id: string }>(
    db,
    'SELECT exercise_id FROM exercise_equipment_link WHERE user_id = ? AND equipment_id = ? ORDER BY exercise_id',
    userId,
    id,
  );
  return rowToEquipment(row, links.map((l) => l.exercise_id));
}

/** Vérifie que des équipements appartiennent à l'utilisateur (404 sinon). */
export function assertEquipmentOwned(db: Db, userId: number, ids: Iterable<number>): void {
  for (const id of new Set(ids)) requireEquipment(db, userId, id);
}

// ───────────── Liens exercice ↔ équipement ─────────────

export const rowToLink = (r: LinkRow): ExerciseEquipmentLink => ({
  id: r.id,
  exercise_id: r.exercise_id,
  equipment_id: r.equipment_id,
  location_id: r.location_id,
  created_at: r.created_at,
});

export function listLinks(db: Db, userId: number, filter: { location_id?: number; exercise_id?: string }): ExerciseEquipmentLink[] {
  const where = ['user_id = ?'];
  const params: (string | number)[] = [userId];
  if (filter.location_id !== undefined) {
    where.push('location_id = ?');
    params.push(filter.location_id);
  }
  if (filter.exercise_id !== undefined) {
    where.push('exercise_id = ?');
    params.push(filter.exercise_id);
  }
  return all<LinkRow>(db, `SELECT * FROM exercise_equipment_link WHERE ${where.join(' AND ')} ORDER BY location_id, exercise_id`, ...params).map(
    rowToLink,
  );
}

/** Crée ou remplace le lien de l'exercice dans le lieu de l'équipement. */
export function upsertLink(db: Db, userId: number, exerciseId: string, equipmentId: number, nowIso: string): ExerciseEquipmentLink {
  const eq = requireEquipment(db, userId, equipmentId);
  run(
    db,
    `INSERT INTO exercise_equipment_link (user_id, exercise_id, equipment_id, location_id, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, location_id, exercise_id) DO UPDATE SET equipment_id = excluded.equipment_id, created_at = excluded.created_at`,
    userId,
    exerciseId,
    eq.id,
    eq.location_id,
    nowIso,
  );
  return rowToLink(
    get<LinkRow>(
      db,
      'SELECT * FROM exercise_equipment_link WHERE user_id = ? AND location_id = ? AND exercise_id = ?',
      userId,
      eq.location_id,
      exerciseId,
    )!,
  );
}

// ───────────── Objectif, niveau, fourchettes ─────────────

interface TrainingProfile {
  goal: TrainingGoal;
  level: ExerciseLevel;
  program: { id: number; name: string; goal: TrainingGoal; level: ExerciseLevel; day_index: number; day: ProgramDay; days: ProgramDay[] } | null;
}

const PROFILE_GOAL: Record<string, TrainingGoal> = { lose: 'fat_loss', gain: 'hypertrophy', maintain: 'general' };

/** Objectif et niveau : programme actif, sinon objectif du profil (perte → perte de gras, prise → hypertrophie). */
export function trainingProfile(db: Db, userId: number): TrainingProfile {
  const next = nextProgramDay(db, userId);
  const p = next ? getProgramRow(db, userId, next.program_id) : undefined;
  if (next && p) {
    const { name, days } = localizeProgramTexts(p, parseDays(p.days), userLocale(db, userId));
    const goal = (p.goal ?? 'general') as TrainingGoal;
    const level = (p.level ?? 'beginner') as ExerciseLevel;
    return {
      goal,
      level,
      program: { id: p.id, name, goal, level, day_index: next.day_index, day: days[next.day_index]!, days },
    };
  }
  const profileGoal = get<{ goal: string | null }>(db, 'SELECT goal FROM profile WHERE user_id = ?', userId)?.goal ?? null;
  const done = get<{ n: number }>(db, "SELECT COUNT(*) AS n FROM workouts WHERE user_id = ? AND status = 'done'", userId)?.n ?? 0;
  return {
    goal: (profileGoal && PROFILE_GOAL[profileGoal]) || 'general',
    level: done >= 12 ? 'intermediate' : 'beginner',
    program: null,
  };
}

interface TargetRow {
  user_id: number;
  exercise_id: string;
  rep_min: number | null;
  rep_max: number | null;
  work_sets: number | null;
  method: 'double_progression';
  last_target: string | null;
  updated_at: string;
}

function lastTargetOf(row: TargetRow | undefined): ExerciseTarget['last_target'] {
  if (!row?.last_target) return null;
  try {
    const v = JSON.parse(row.last_target) as ExerciseTarget['last_target'];
    return v && Array.isArray(v.reps) ? v : null;
  } catch {
    return null;
  }
}

export const getTargetRow = (db: Db, userId: number, exerciseId: string): TargetRow | undefined =>
  get<TargetRow>(db, 'SELECT * FROM exercise_targets WHERE user_id = ? AND exercise_id = ?', userId, exerciseId);

/** Réglages personnalisés de l'utilisateur. */
export function listCustomTargets(db: Db, userId: number): ExerciseTarget[] {
  return all<TargetRow>(
    db,
    'SELECT * FROM exercise_targets WHERE user_id = ? AND rep_min IS NOT NULL ORDER BY exercise_id',
    userId,
  ).map((r) => ({
    exercise_id: r.exercise_id,
    rep_min: r.rep_min!,
    rep_max: r.rep_max!,
    work_sets: r.work_sets ?? DEFAULT_WORK_SETS,
    method: r.method,
    source: 'custom',
    last_target: lastTargetOf(r),
    updated_at: r.updated_at,
  }));
}

/** Contexte de résolution des fourchettes : modèle ou jour de programme explicite. */
export interface TargetContext {
  template?: TemplateExercise[];
  programDay?: TemplateExercise[];
}

/**
 * Fourchette effective : réglage de l'exercice > modèle / jour de programme fourni > programme actif (jour suivant,
 * puis autres jours) > objectif. Un texte non numérique (« 30 s ») retombe sur l'objectif (séries conservées).
 */
export function effectiveTarget(db: Db, userId: number, exerciseId: string, ctx: TargetContext, tp: TrainingProfile): ExerciseTarget {
  const row = getTargetRow(db, userId, exerciseId);
  const common = { exercise_id: exerciseId, method: 'double_progression' as const, last_target: lastTargetOf(row), updated_at: row?.updated_at ?? null };
  if (row && row.rep_min !== null && row.rep_max !== null) {
    return { ...common, rep_min: row.rep_min, rep_max: row.rep_max, work_sets: row.work_sets ?? DEFAULT_WORK_SETS, source: 'custom' };
  }
  const goalRange = defaultRepRange(tp.goal);
  const from = (list: TemplateExercise[] | undefined, source: ExerciseTarget['source']): ExerciseTarget | null => {
    const te = list?.find((e) => e.exercise_id === exerciseId);
    if (!te) return null;
    const r = parseRepRange(te.reps);
    return { ...common, rep_min: r?.rep_min ?? goalRange.rep_min, rep_max: r?.rep_max ?? goalRange.rep_max, work_sets: Math.min(10, te.sets), source: r ? source : 'goal' };
  };
  const program = tp.program;
  return (
    from(ctx.template, 'template') ??
    from(ctx.programDay, 'program') ??
    from(program?.day.exercises, 'program') ??
    from(program?.days.flatMap((d) => d.exercises), 'program') ?? {
      ...common,
      ...goalRange,
      work_sets: DEFAULT_WORK_SETS,
      source: 'goal',
    }
  );
}

// ───────────── Historique comparable ─────────────

interface HistoryRow {
  workout_id: string;
  started_at: string;
  location_id: number | null;
  reps: number;
  weight_kg: number | null;
  equipment_id: number | null;
  duration_s: number | null;
}

/** Séries de travail faites (séances terminées) d'un exercice, chronologiques (répétitions ou durée renseignées). */
function historyRows(db: Db, userId: number, exerciseId: string): HistoryRow[] {
  return all<HistoryRow>(
    db,
    `SELECT s.workout_id, w.started_at, w.location_id, COALESCE(s.reps, 0) AS reps, s.weight_kg, s.equipment_id, s.duration_s
       FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
      WHERE w.user_id = ? AND s.user_id = ? AND w.status = 'done' AND s.done = 1 AND s.is_warmup = 0
        AND s.exercise_id = ? AND (s.reps > 0 OR s.duration_s > 0)
      ORDER BY w.started_at, w.id, s.exercise_order, s.set_index`,
    userId,
    userId,
    exerciseId,
  );
}

function group(rows: HistoryRow[]): CoachHistorySession[] {
  const map = new Map<string, CoachHistorySession>();
  for (const r of rows) {
    let s = map.get(r.workout_id);
    if (!s) {
      s = { workout_id: r.workout_id, date: r.started_at, sets: [] };
      map.set(r.workout_id, s);
    }
    s.sets.push(r.duration_s !== null ? { reps: r.reps, weight_kg: r.weight_kg, duration_s: r.duration_s } : { reps: r.reps, weight_kg: r.weight_kg });
  }
  return [...map.values()];
}

/** Historique comparable : même exercice et même équipement ; repli : même exercice (tout équipement). */
export function comparableHistory(
  rows: HistoryRow[],
  equipmentId: number | null,
): { history: CoachHistorySession[]; match: 'equipment' | 'exercise' } {
  if (equipmentId !== null) {
    const same = rows.filter((r) => r.equipment_id === equipmentId);
    if (same.length) return { history: group(same), match: 'equipment' };
  }
  return { history: group(rows), match: 'exercise' };
}

// ───────────── Suggestions ─────────────

export interface SuggestionItem {
  exercise_id: string;
  catalog_equipment: string | null;
  /** Équipement imposé (vérifié par l'appelant), -1 : aucun (pas par défaut), sinon choix automatique dans le lieu. */
  equipment_id?: number | null;
  /** Fourchette imposée (séance composée) ; un réglage personnalisé de l'exercice reste prioritaire. */
  target?: Omit<CoachTarget, 'method'>;
}

/** Mesure et charge des exercices visibles (phase 18 : exercices au temps, exercices sans charge). */
export function exerciseTraits(db: Db, userId: number, ids: string[]): Map<string, { measure: 'reps' | 'time'; loadable: boolean }> {
  const out = new Map<string, { measure: 'reps' | 'time'; loadable: boolean }>();
  if (!ids.length) return out;
  for (const r of all<{ id: string; measure: string | null; loadable: number | null }>(
    db,
    `SELECT id, measure, loadable FROM exercises WHERE (user_id IS NULL OR user_id = ?) AND id IN (${ids.map(() => '?').join(',')})`,
    userId,
    ...ids,
  )) {
    out.set(r.id, { measure: r.measure === 'time' ? 'time' : 'reps', loadable: r.loadable !== 0 });
  }
  return out;
}

/** Fourchette de durée d'un exercice au temps : texte « 10-30 s » du modèle / jour de programme, sinon null (défaut). */
function durationRangeOf(exerciseId: string, ctx: TargetContext, tp: TrainingProfile): DurationRange | null {
  for (const list of [ctx.template, ctx.programDay, tp.program?.day.exercises, tp.program?.days.flatMap((d) => d.exercises)]) {
    const te = list?.find((e) => e.exercise_id === exerciseId);
    if (te) return parseDurationRange(te.reps);
  }
  return null;
}

/** Suggestions de charge pour une liste d'exercices dans un lieu (même ordre). */
export function buildSuggestions(
  db: Db,
  userId: number,
  locationId: number,
  items: SuggestionItem[],
  ctx: TargetContext = {},
  tp: TrainingProfile = trainingProfile(db, userId),
): CoachSuggestion[] {
  const located = listEquipment(db, userId, locationId);
  const links = new Map(listLinks(db, userId, { location_id: locationId }).map((l) => [l.exercise_id, l.equipment_id]));
  const traits = exerciseTraits(db, userId, [...new Set(items.map((i) => i.exercise_id))]);
  return items.map((item) => {
    const rows = historyRows(db, userId, item.exercise_id);
    const trait = traits.get(item.exercise_id) ?? { measure: 'reps' as const, loadable: true };
    const gentle = trait.measure === 'time' || !trait.loadable;
    let equipment: GymEquipment | null = null;
    if (gentle || item.equipment_id === COACH_EQUIPMENT_NONE) {
      equipment = null;
    } else if (item.equipment_id) {
      equipment = loadEquipment(db, userId, item.equipment_id);
    } else {
      const lastUsed = [...rows].reverse().find((r) => r.equipment_id !== null && (r.location_id === locationId || r.location_id === null));
      equipment = pickEquipment(item.catalog_equipment, located, links.get(item.exercise_id) ?? null, lastUsed?.equipment_id ?? null);
    }
    const eff = effectiveTarget(db, userId, item.exercise_id, ctx, tp);
    const target = eff.source === 'custom' || !item.target ? eff : { ...item.target, method: 'double_progression' as const };
    const { history, match } = comparableHistory(rows, equipment?.id ?? null);
    return suggestNext({
      exercise_id: item.exercise_id,
      catalog_equipment: item.catalog_equipment,
      equipment: equipment ? equipmentConfig(equipment.kind, settingsJson(equipment)) : null,
      equipment_id: equipment?.id ?? null,
      target: { rep_min: target.rep_min, rep_max: target.rep_max, work_sets: target.work_sets, source: target.source },
      history,
      history_match: match,
      ...(gentle ? { measure: trait.measure, loadable: trait.loadable, duration_range: durationRangeOf(item.exercise_id, ctx, tp) } : {}),
    });
  });
}

/** Clé de matériel du catalogue des exercices visibles. */
export function catalogEquipmentOf(db: Db, userId: number, ids: string[]): Map<string, string | null> {
  const out = new Map<string, string | null>();
  if (!ids.length) return out;
  const rows = all<{ id: string; equipment: string | null }>(
    db,
    `SELECT id, equipment FROM exercises WHERE (user_id IS NULL OR user_id = ?) AND id IN (${ids.map(() => '?').join(',')})`,
    userId,
    ...ids,
  );
  for (const r of rows) out.set(r.id, r.equipment);
  return out;
}

/** Enregistre la dernière cible du coach par exercice (séance sauvegardée avec des cibles). */
export function recordLastTargets(db: Db, userId: number, workoutId: string, sets: ReadonlyArray<WorkoutSet>, nowIso: string): void {
  const byExercise = new Map<string, WorkoutSet[]>();
  for (const s of sets) {
    if (s.is_warmup || (s.target_reps == null && s.target_weight_kg == null)) continue;
    const list = byExercise.get(s.exercise_id) ?? [];
    list.push(s);
    byExercise.set(s.exercise_id, list);
  }
  for (const [exerciseId, list] of byExercise) {
    list.sort((a, b) => a.set_index - b.set_index);
    const last = {
      weight_kg: list.find((s) => s.target_weight_kg != null)?.target_weight_kg ?? null,
      reps: list.flatMap((s) => (s.target_reps != null ? [s.target_reps] : [])),
      workout_id: workoutId,
      at: nowIso,
    };
    run(
      db,
      `INSERT INTO exercise_targets (user_id, exercise_id, last_target, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, exercise_id) DO UPDATE SET last_target = excluded.last_target`,
      userId,
      exerciseId,
      JSON.stringify(last),
      nowIso,
    );
  }
}

// ───────────── Séance proposée ─────────────

const LEG_OR_HEAVY_SETS = 2; // séries de travail sur un muscle principal = travail « lourd » (récupération)

function candidateRows(db: Db, userId: number, extraIds: string[]): { rows: ExerciseRow[]; practiced: Set<string>; inPrograms: Set<string> } {
  const practiced = new Set(
    all<{ id: string }>(
      db,
      `SELECT DISTINCT s.exercise_id AS id FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
        WHERE s.user_id = ? AND w.user_id = ? AND w.status = 'done' AND s.done = 1`,
      userId,
      userId,
    ).map((r) => r.id),
  );
  const inPrograms = new Set<string>(BUILTIN_PROGRAMS.flatMap((p) => p.days.flatMap((d) => d.exercises.map((e) => e.exercise_id))));
  for (const r of all<{ id: string | null }>(
    db,
    `SELECT DISTINCT json_extract(e.value, '$.exercise_id') AS id FROM workout_templates t, json_each(t.exercises) e WHERE t.user_id = ?
     UNION SELECT DISTINCT json_extract(e.value, '$.exercise_id') FROM programs p, json_each(p.days) d, json_each(d.value, '$.exercises') e
      WHERE p.user_id = ?`,
    userId,
    userId,
  )) {
    if (r.id) inPrograms.add(r.id);
  }
  const ids = [...new Set([...COACH_STAPLES, ...inPrograms, ...practiced, ...extraIds])];
  const wanted = new Set(extraIds);
  const rows: ExerciseRow[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    rows.push(
      ...all<ExerciseRow>(
        db,
        `SELECT * FROM exercises WHERE (user_id IS NULL OR user_id = ?) AND id IN (${chunk.map(() => '?').join(',')}) ORDER BY id`,
        userId,
        ...chunk,
      ).filter((r) => r.loadable !== 0 || wanted.has(r.id)), // catalogue maison (sans charge) : seulement s'il est demandé (programme)
    );
  }
  return { rows, practiced, inPrograms };
}

const toCandidate = (
  r: ExerciseRow,
  practiced: Set<string>,
  inPrograms: Set<string>,
  lang: AppLocale,
): CoachCandidate => ({
  id: r.id,
  name: displayName(r, lang),
  equipment: r.equipment,
  mechanic: r.mechanic,
  force: r.force,
  level: (['beginner', 'intermediate', 'expert'].includes(r.level ?? '') ? r.level : 'beginner') as ExerciseLevel,
  category: r.category ?? 'strength',
  primary_muscles: parseStringArray(r.primary_muscles),
  secondary_muscles: parseStringArray(r.secondary_muscles),
  practiced: practiced.has(r.id),
  in_programs: inPrograms.has(r.id),
  ...(r.loadable === 0 ? { gentle: true } : {}),
});

/** Heures depuis le dernier travail lourd de chaque muscle principal (72 dernières heures) et séries sur 7 jours. */
function recentLoad(db: Db, userId: number, now: Date): { hours: Record<string, number>; week: Record<'push' | 'pull' | 'legs', number> } {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const rows = all<{ workout_id: string; started_at: string; exercise_id: string; n: number; primary_muscles: string; force: string | null }>(
    db,
    `SELECT s.workout_id, w.started_at, s.exercise_id, COUNT(*) AS n, e.primary_muscles, e.force
       FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
       JOIN exercises e ON e.id = s.exercise_id AND (e.user_id IS NULL OR e.user_id = ?)
      WHERE s.user_id = ? AND w.user_id = ? AND s.done = 1 AND s.is_warmup = 0 AND w.started_at >= ?
      GROUP BY s.workout_id, s.exercise_id`,
    userId,
    userId,
    userId,
    since,
  );
  const hours: Record<string, number> = {};
  const week = { push: 0, pull: 0, legs: 0 };
  for (const r of rows) {
    const muscles = parseStringArray(r.primary_muscles);
    const pattern = movementPattern({ primary_muscles: muscles, force: r.force });
    if (pattern === 'push' || pattern === 'pull' || pattern === 'legs') week[pattern] += r.n;
    if (r.n < LEG_OR_HEAVY_SETS) continue;
    const h = Math.max(0, (now.getTime() - Date.parse(r.started_at)) / 3_600_000);
    if (h > 72) continue;
    for (const m of muscles) hours[m] = Math.min(hours[m] ?? Infinity, Math.round(h * 10) / 10);
  }
  return { hours, week };
}

/** Graine stable pour la journée et l'utilisateur (FNV-1a). */
export function dailySeed(userId: number, day: string): number {
  let h = 0x811c9dc5;
  for (const ch of `${userId}:${day}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

export interface ProposeOptions {
  now: Date;
  tz: string;
  dataDir: string;
}

/** « Le coach me propose une séance » : séance prête (non enregistrée), sans IA. */
export function proposeSession(
  db: Db,
  userId: number,
  locationId: number,
  req: Omit<CoachSessionRequest, 'location_id'>,
  opts: ProposeOptions,
): CoachSessionResponse {
  const tp = trainingProfile(db, userId);
  const comfort = req.comfort ?? false;
  const useProgram = !req.focus && req.use_program !== false && tp.program !== null;
  const program = useProgram ? tp.program : null;
  const goal = tp.goal;
  const level = tp.level;
  const { rows, practiced, inPrograms } = candidateRows(db, userId, program ? program.day.exercises.map((e) => e.exercise_id) : []);
  const byId = new Map(rows.map((r) => [r.id, r]));
  const kinds = all<{ kind: GymEquipmentKind }>(db, 'SELECT DISTINCT kind FROM gym_equipment WHERE user_id = ? AND location_id = ?', userId, locationId).map(
    (r) => r.kind,
  );
  const { hours, week } = recentLoad(db, userId, opts.now);
  const seed = req.seed ?? dailySeed(userId, localDate(opts.now, opts.tz));
  const lang = userLocale(db, userId);
  const input: ComposeInput = {
    minutes: req.minutes,
    goal,
    level,
    comfort,
    avoid_muscles: req.avoid_muscles,
    focus: req.focus ?? null,
    available_equipment: catalogEquipmentFor(kinds),
    hours_since_muscle: hours,
    week_sets: week,
    candidates: rows.map((r) => toCandidate(r, practiced, inPrograms, lang)),
    seed,
  };
  const composed = program ? adaptProgramDay(program.day, input) : composeSession(input);
  const present = composed.exercises.filter((e) => byId.has(e.exercise_id));
  const suggestions = buildSuggestions(
    db,
    userId,
    locationId,
    present.map((e) => ({
      exercise_id: e.exercise_id,
      catalog_equipment: byId.get(e.exercise_id)!.equipment,
      target: { rep_min: e.rep_min, rep_max: e.rep_max, work_sets: e.sets, source: program ? 'program' : 'goal' },
    })),
    { programDay: program?.day.exercises },
    tp,
  );
  const located = listEquipment(db, userId, locationId);
  const unit =
    get<{ unit_system: string }>(db, 'SELECT unit_system FROM user_preferences WHERE user_id = ?', userId)?.unit_system === 'imperial'
      ? ('imperial' as const)
      : ('metric' as const);
  const workoutId = randomUUID();
  const sets: WorkoutSet[] = [];
  const exercises: CoachSessionResponse['exercises'] = present.map((e, order) => {
    const row = byId.get(e.exercise_id)!;
    const suggestion = suggestions[order]!;
    const eq = suggestion.equipment_id !== null ? located.find((x) => x.id === suggestion.equipment_id) : undefined;
    const src = eq ? equipmentConfig(eq.kind, settingsJson(eq)) : defaultLoadSource(row.equipment);
    // Phase 20 : échauffement calculé (shared/warmup.ts), arrondi au matériel ou au pas de l'unité affichée.
    const warmup = e.warmup
      ? warmupPlan(suggestion.weight_kg, src, { unit, barbell: row.equipment === 'barbell' || row.equipment === 'e-z curl bar' })
      : [];
    const workSets = suggestion.target.work_sets;
    let index = 0;
    const base = { exercise_id: e.exercise_id, exercise_order: order, done: false, completed_at: null, equipment_id: suggestion.equipment_id };
    for (const w of warmup) {
      sets.push({ ...base, id: randomUUID(), set_index: index++, reps: w.reps, weight_kg: w.weight_kg, rest_s: 60, is_warmup: true, target_reps: w.reps, target_weight_kg: w.weight_kg });
    }
    for (let i = 0; i < workSets; i++) {
      if (suggestion.measure === 'time') {
        const duration = suggestion.durations_s?.[i] ?? suggestion.duration_range?.min_s ?? null;
        sets.push({
          ...base,
          id: randomUUID(),
          set_index: index++,
          reps: null,
          weight_kg: null,
          rest_s: e.rest_s,
          is_warmup: false,
          target_reps: null,
          target_weight_kg: null,
          duration_s: duration,
          target_duration_s: duration,
        });
        continue;
      }
      const reps = suggestion.reps[i] ?? suggestion.target.rep_min;
      sets.push({
        ...base,
        id: randomUUID(),
        set_index: index++,
        reps,
        weight_kg: suggestion.weight_kg,
        rest_s: e.rest_s,
        is_warmup: false,
        target_reps: reps,
        target_weight_kg: suggestion.weight_kg,
      });
    }
    return {
      exercise: rowToSummary(row, opts.dataDir, lang),
      pattern: e.pattern,
      compound: e.compound,
      sets: workSets,
      rest_s: e.rest_s,
      warmup,
      suggestion,
      why: e.why,
      why_keys: e.why_keys,
      why_params: e.why_params,
    };
  });
  return {
    workout: {
      id: workoutId,
      name: program ? program.day.name : COACH_SESSION_NAME[lang],
      status: 'active',
      started_at: opts.now.toISOString(),
      ended_at: null,
      template_id: null,
      program_id: program ? program.id : null,
      program_day_index: program ? program.day_index : null,
      notes: null,
      location_id: locationId,
      sets,
    },
    exercises,
    source: program ? 'program' : 'goal',
    program: program ? { program_id: program.id, program_name: program.name, day_index: program.day_index, day_name: program.day.name } : null,
    goal,
    level,
    comfort,
    location_id: locationId,
    estimated_minutes: composed.estimated_minutes,
    recovering_muscles: composed.recovering_muscles,
    default_steps: exercises.some((x) => x.suggestion.default_steps),
    seed,
  };
}
