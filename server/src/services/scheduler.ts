/**
 * Planificateur des notifications Web Push (démarré par index.ts, jamais par buildApp).
 * - minuteur de repos : `scheduled_pushes` arrivés à échéance ;
 * - rappels : à l'heure locale (fuseau `config.tz`) les jours choisis.
 * `tick(now)` est déterministe et testable ; `startScheduler` l'appelle toutes les 15 s.
 */
import type { ReminderKind } from '../../../shared/types';
import { all, run, type Db } from '../db/index';
import type { PushSender } from '../types';
import { totalsForDate } from './diary';
import { effectiveTargets } from './profile';
import { nextProgramDay } from './programs';
import { REMINDER_OPTIONS, REST_TIMER_OPTIONS, sendToUser, type PushPayload } from './push';
import { localClock, parseReminderDays, timeToMinutes, type ReminderRow } from './reminders';

export const SCHEDULER_INTERVAL_MS = 15_000;
/** Un minuteur de repos en retard de plus de 2 min n'a plus de sens : il est supprimé sans envoi. */
export const REST_TIMER_MAX_LATE_MS = 2 * 60_000;
/** Un rappel en retard de plus de 30 min (serveur éteint) n'est pas envoyé. */
export const REMINDER_MAX_LATE_MIN = 30;

export interface SchedulerDeps {
  db: Db;
  push: PushSender;
  tz: string;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export interface TickResult {
  restTimers: number;
  reminders: number;
}

const nf = new Intl.NumberFormat('fr-CH', { maximumFractionDigits: 0 });
const fmt = (n: number) => nf.format(Math.round(n));

interface ScheduledRow {
  id: number;
  user_id: number;
  fire_at: string;
  payload: string;
}

function restTimerPayload(raw: string): PushPayload {
  let p: Partial<PushPayload> = {};
  try {
    const v: unknown = JSON.parse(raw);
    if (typeof v === 'object' && v !== null) p = v as Partial<PushPayload>;
  } catch {
    // payload corrompu : contenu par défaut
  }
  return {
    title: typeof p.title === 'string' && p.title ? p.title : 'Repos terminé 💪',
    body: typeof p.body === 'string' && p.body ? p.body : 'Place à la série suivante !',
    tag: 'rest-timer',
    url: typeof p.url === 'string' && p.url ? p.url : '/entrainement/seance',
  };
}

async function fireRestTimers(deps: SchedulerDeps, now: Date): Promise<number> {
  const { db } = deps;
  const due = all<ScheduledRow>(
    db,
    "SELECT id, user_id, fire_at, payload FROM scheduled_pushes WHERE sent = 0 AND kind = 'rest_timer' AND fire_at <= ? ORDER BY fire_at",
    now.toISOString(),
  );
  let fired = 0;
  for (const row of due) {
    const late = now.getTime() - Date.parse(row.fire_at);
    if (!(late <= REST_TIMER_MAX_LATE_MS)) {
      run(db, 'DELETE FROM scheduled_pushes WHERE id = ?', row.id);
      deps.log?.('Minuteur de repos expiré ignoré', { id: row.id, lateMs: late });
      continue;
    }
    // Marqué avant l'envoi : jamais d'envoi en double, même si un tick se chevauche.
    if (run(db, 'UPDATE scheduled_pushes SET sent = 1 WHERE id = ? AND sent = 0', row.id).changes === 0) continue;
    await sendToUser(db, deps.push, row.user_id, restTimerPayload(row.payload), REST_TIMER_OPTIONS, deps.log);
    fired++;
  }
  return fired;
}

/**
 * Contenu d'un rappel, ou null s'il n'a pas lieu d'être envoyé (ex. objectif d'eau atteint).
 * Calculé avec le profil, le journal et le programme du propriétaire du rappel.
 */
export function reminderPayload(
  db: Db,
  r: { id: number; user_id: number; kind: ReminderKind; label: string },
  today: string,
): PushPayload | null {
  const userId = r.user_id;
  const tag = `reminder-${r.id}`;
  switch (r.kind) {
    case 'meal': {
      const targets = effectiveTargets(db, userId, today);
      const totals = totalsForDate(db, userId, today);
      let body = 'Pensez à noter votre repas.';
      if (targets) {
        const remaining = targets.kcal - totals.kcal;
        body =
          remaining >= 0
            ? `Il vous reste ${fmt(remaining)} kcal aujourd’hui. ${body}`
            : `Objectif dépassé de ${fmt(-remaining)} kcal aujourd’hui. ${body}`;
      }
      return { title: r.label, body, tag, url: '/journal' };
    }
    case 'water': {
      const targets = effectiveTargets(db, userId, today);
      const drunk = totalsForDate(db, userId, today).water_ml;
      if (targets && targets.water_ml > 0) {
        if (drunk >= targets.water_ml) return null;
        return {
          title: 'Hydratation 💧',
          body: `Vous avez bu ${fmt(drunk)} ml sur ${fmt(targets.water_ml)} ml.`,
          tag,
          url: '/',
        };
      }
      return { title: 'Hydratation 💧', body: `Vous avez bu ${fmt(drunk)} ml aujourd’hui. Pensez à boire.`, tag, url: '/' };
    }
    case 'workout': {
      const next = nextProgramDay(db, userId);
      const body = next
        ? `Au programme : ${next.day_name} (${next.program_name}).`
        : 'C’est l’heure de votre séance d’entraînement !';
      return { title: r.label, body, tag, url: '/entrainement' };
    }
    case 'custom':
      return { title: r.label, body: '', tag, url: '/' };
  }
}

async function fireReminders(deps: SchedulerDeps, now: Date): Promise<number> {
  const { db } = deps;
  const clock = localClock(now, deps.tz);
  const rows = all<ReminderRow>(
    db,
    `SELECT r.* FROM reminders r JOIN users u ON u.id = r.user_id
      WHERE r.enabled = 1 AND u.status <> 'disabled' AND (r.last_fired_on IS NULL OR r.last_fired_on <> ?)`,
    clock.date,
  );
  let fired = 0;
  for (const r of rows) {
    if (!parseReminderDays(r.days).includes(clock.isoDay)) continue;
    const late = clock.minutes - timeToMinutes(r.time);
    if (late < 0) continue; // pas encore l'heure
    // Atteint aujourd'hui : marqué même si trop tard ou sans objet, pour ne plus le réévaluer.
    if (
      run(
        db,
        'UPDATE reminders SET last_fired_on = ? WHERE id = ? AND (last_fired_on IS NULL OR last_fired_on <> ?)',
        clock.date,
        r.id,
        clock.date,
      ).changes === 0
    ) {
      continue;
    }
    if (late > REMINDER_MAX_LATE_MIN) {
      deps.log?.('Rappel en retard ignoré', { id: r.id, lateMin: late });
      continue;
    }
    try {
      const payload = reminderPayload(db, r, clock.date);
      if (!payload) continue;
      await sendToUser(db, deps.push, r.user_id, payload, REMINDER_OPTIONS, deps.log);
      fired++;
    } catch (err) {
      // Un rappel en erreur ne doit pas empêcher les suivants.
      deps.log?.('Échec d’un rappel', { id: r.id, err: String(err) });
    }
  }
  return fired;
}

/** Un passage du planificateur à l'instant `now`. */
export async function tick(deps: SchedulerDeps, now: Date): Promise<TickResult> {
  const restTimers = await fireRestTimers(deps, now);
  const reminders = await fireReminders(deps, now);
  return { restTimers, reminders };
}

/** Démarre le planificateur (un tick immédiat puis toutes les 15 s, sans chevauchement). Renvoie la fonction d'arrêt. */
export function startScheduler(
  deps: SchedulerDeps,
  now: () => Date = () => new Date(),
  intervalMs = SCHEDULER_INTERVAL_MS,
): () => void {
  let running = false;
  const run1 = async () => {
    if (running) return;
    running = true;
    try {
      await tick(deps, now());
    } catch (err) {
      deps.log?.('Erreur du planificateur de notifications', { err: String(err) });
    } finally {
      running = false;
    }
  };
  void run1();
  const timer = setInterval(() => void run1(), intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
