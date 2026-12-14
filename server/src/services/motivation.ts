/**
 * Régularité et badges (phase 22) : données de l'utilisateur seul, calcul pur dans `shared/motivation.ts`.
 * Préférence `badges` désactivée → rien n'est calculé ni renvoyé.
 */
import type { Motivation } from '../../../shared/types';
import { computeMotivation } from '../../../shared/motivation';
import { all, type Db } from '../db/index';
import { localDate } from './dates';
import { getPreferences } from './preferences';

export function motivationOf(db: Db, userId: number, now: Date, defaultTz: string): Motivation {
  const prefs = getPreferences(db, userId, defaultTz);
  if (!prefs.badges) {
    return { enabled: false, active_days_7: 0, active_days_28: 0, active_weeks_streak: 0, active_weeks_total: 0, logged_days_total: 0, badges: [] };
  }
  const tz = prefs.timezone;
  const workoutDates = all<{ started_at: string }>(db, "SELECT started_at FROM workouts WHERE user_id = ? AND status = 'done'", userId).map((w) =>
    localDate(new Date(w.started_at), tz),
  );
  const cardio = all<{ date: string; duration_s: number }>(db, 'SELECT date, duration_s FROM cardio_sessions WHERE user_id = ?', userId);
  const loggedDates = all<{ date: string }>(db, 'SELECT DISTINCT date FROM diary_entries WHERE user_id = ?', userId).map((d) => d.date);
  return { enabled: true, ...computeMotivation({ today: localDate(now, tz), workoutDates, cardio, loggedDates }) };
}
