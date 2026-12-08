/**
 * Objectifs différents les jours d'entraînement et les jours de repos (phase 18) : réglage, choix manuel du type
 * d'un jour et objectifs appliqués à une date. Calcul pur dans shared/cycling.ts ; détection dans trainingDay.ts.
 *
 * Objectifs d'un jour = objectifs de base (automatiques — dernière pesée — ou manuels, services/profile.ts) si le
 * réglage est désactivé, sinon ceux du type du jour (choix manuel > séance faite > séance prévue > repos).
 * Le nombre de jours d'entraînement par semaine est lu au moment du calcul (programme suivi actuel ou saisie).
 */
import type { CyclingResponse, CyclingSettings, DayPlan, DayType, NutritionTargets } from '../../../shared/types';
import { DEFAULT_CYCLING, cyclingPlan, targetsForDay, trainingDaysPerWeek } from '../../../shared/cycling';
import { all, get, run, type Db } from '../db/index';
import { addDaysIso, localDate } from './dates';
import { userTimeZone } from './preferences';
import { baseTargets } from './profile';
import { detectTrainingDays, type DetectionContext } from './trainingDay';

interface CyclingRow {
  enabled: number;
  gap_mode: CyclingSettings['gap_mode'];
  gap_kcal: number;
  split: CyclingSettings['split'];
  training_days_source: CyclingSettings['training_days_source'];
  training_days_per_week: number;
}

export function getCyclingSettings(db: Db, userId: number): CyclingSettings {
  const r = get<CyclingRow>(
    db,
    `SELECT enabled, gap_mode, gap_kcal, split, training_days_source, training_days_per_week
       FROM nutrition_cycling WHERE user_id = ?`,
    userId,
  );
  if (!r) return { ...DEFAULT_CYCLING };
  return {
    enabled: r.enabled === 1,
    gap_mode: r.gap_mode,
    gap_kcal: r.gap_kcal,
    split: r.split,
    training_days_source: r.training_days_source,
    training_days_per_week: r.training_days_per_week,
  };
}

export function saveCyclingSettings(db: Db, userId: number, s: CyclingSettings, nowIso: string): void {
  run(
    db,
    `INSERT INTO nutrition_cycling (user_id, enabled, gap_mode, gap_kcal, split, training_days_source, training_days_per_week, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET enabled = excluded.enabled, gap_mode = excluded.gap_mode, gap_kcal = excluded.gap_kcal,
       split = excluded.split, training_days_source = excluded.training_days_source,
       training_days_per_week = excluded.training_days_per_week, updated_at = excluded.updated_at`,
    userId,
    s.enabled ? 1 : 0,
    s.gap_mode,
    s.gap_kcal,
    s.split,
    s.training_days_source,
    s.training_days_per_week,
    nowIso,
  );
}

/** Jours par semaine du programme suivi par l'utilisateur, null sans programme actif. */
export function activeProgramDaysPerWeek(db: Db, userId: number): number | null {
  const r = get<{ days_per_week: number }>(
    db,
    `SELECT p.days_per_week FROM user_program_state st JOIN programs p ON p.id = st.program_id
      WHERE st.user_id = ? AND st.active = 1 AND (p.user_id IS NULL OR p.user_id = ?) LIMIT 1`,
    userId,
    userId,
  );
  return r?.days_per_week ?? null;
}

/** Réglage, programme suivi et plan calculé sur les objectifs de base de `date`. */
export function cyclingState(db: Db, userId: number, date: string): CyclingResponse {
  const settings = getCyclingSettings(db, userId);
  const programDays = activeProgramDaysPerWeek(db, userId);
  const base = baseTargets(db, userId, date);
  return {
    settings,
    program_days_per_week: programDays,
    plan: base ? cyclingPlan(base, settings, trainingDaysPerWeek(settings, programDays)) : null,
  };
}

// ───────────── Type d'un jour choisi par l'utilisateur ─────────────

export function setDayType(db: Db, userId: number, date: string, type: DayType | 'auto', nowIso: string): void {
  if (type === 'auto') {
    run(db, 'DELETE FROM day_types WHERE user_id = ? AND date = ?', userId, date);
    return;
  }
  run(
    db,
    `INSERT INTO day_types (user_id, date, type, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, date) DO UPDATE SET type = excluded.type, updated_at = excluded.updated_at`,
    userId,
    date,
    type,
    nowIso,
  );
}

function dayTypeOverrides(db: Db, userId: number, from: string, to: string): Map<string, DayType> {
  return new Map(
    all<{ date: string; type: DayType }>(db, 'SELECT date, type FROM day_types WHERE user_id = ? AND date BETWEEN ? AND ?', userId, from, to).map(
      (r) => [r.date, r.type],
    ),
  );
}

// ───────────── Objectifs d'un jour ─────────────

/** Fuseau et date du jour de l'utilisateur (détection : séances en date locale, séances prévues à partir d'aujourd'hui). */
export interface DayClock {
  tz: string;
  today: string;
}

export function dayClock(db: Db, userId: number, now: Date, fallbackTz: string): DayClock {
  const tz = userTimeZone(db, userId, fallbackTz);
  return { tz, today: localDate(now, tz) };
}

/** Type et objectifs de chaque jour de [from, to] (intervalle borné par l'appelant). */
export function dayPlans(db: Db, userId: number, from: string, to: string, clock: DayClock): DayPlan[] {
  const ctx: DetectionContext = { db, userId, tz: clock.tz, today: clock.today };
  const detected = detectTrainingDays(ctx, from, to);
  const overrides = dayTypeOverrides(db, userId, from, to);
  const settings = getCyclingSettings(db, userId);
  const days = trainingDaysPerWeek(settings, activeProgramDaysPerWeek(db, userId));
  // Les objectifs de base ne changent qu'avec une nouvelle pesée : un calcul par base distincte.
  const plans = new Map<string, ReturnType<typeof cyclingPlan>>();
  const out: DayPlan[] = [];
  for (let date = from; date <= to; date = addDaysIso(date, 1)) {
    const signal = detected.get(date);
    const detectedType: DayType = signal ? 'training' : 'rest';
    const manual = overrides.get(date);
    const type = manual ?? detectedType;
    const base = baseTargets(db, userId, date);
    let targets: NutritionTargets | null = base;
    if (base && settings.enabled) {
      const key = JSON.stringify(base);
      let plan = plans.get(key);
      if (!plan) {
        plan = cyclingPlan(base, settings, days);
        plans.set(key, plan);
      }
      targets = targetsForDay(plan, base, type, true);
    }
    out.push({
      date,
      type,
      source: manual ? 'manual' : (signal ?? 'none'),
      detected: detectedType,
      cycling: settings.enabled,
      targets,
    });
  }
  return out;
}

export function dayPlan(db: Db, userId: number, date: string, clock: DayClock): DayPlan {
  return dayPlans(db, userId, date, date, clock)[0]!;
}

/**
 * Objectifs appliqués à `date` (null sans profil) : journal, tableau de bord, rappels « reste X kcal ».
 * Le batch cooking utilise la base (moyenne hebdomadaire), voir docs/BATCH_COOKING.md.
 */
export function dayTargets(db: Db, userId: number, date: string, clock: DayClock): NutritionTargets | null {
  if (!getCyclingSettings(db, userId).enabled) return baseTargets(db, userId, date);
  return dayPlan(db, userId, date, clock).targets;
}
