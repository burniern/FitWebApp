/**
 * Partage en lecture seule avec un coach / un proche (phase 22, docs/SOCIAL.md §Partage, docs/SECURITE.md §6).
 *
 * - Compte à compte, **entre amis** seulement (le destinataire a accepté une demande d'ami : aucune nouvelle surface
 *   d'énumération), invitation à accepter par le destinataire ;
 * - catégories choisies (entraînement, nutrition, poids, mensurations), expiration facultative, révocable à tout
 *   moment par le propriétaire, arrêt possible par le destinataire ;
 * - **lecture seule** : aucune route d'écriture n'existe pour le destinataire ; chaque lecture vérifie, à chaque
 *   requête, le partage actif, non expiré, le destinataire, la catégorie et l'absence de blocage ; sinon 404 ;
 * - **journalisé** : chaque consultation est enregistrée (`share_views`), visible du propriétaire seulement (ni de
 *   l'administrateur ni du super admin) ;
 * - retrait d'ami ou blocage : partages révoqués dans les deux sens.
 */
import { z } from 'zod';
import type {
  CardioActivity,
  MealKey,
  Share,
  ShareCategory,
  SharedMeasurements,
  SharedNutrition,
  SharedNutritionDay,
  SharedOverview,
  SharedTraining,
  SharedWeights,
  SharesOverview,
  ShareStatus,
  ShareView,
} from '../../../shared/types';
import { SHARE_CATEGORIES } from '../../../shared/social';
import { all, get, run, transaction, type Db } from '../db/index';
import { badRequest, notFound } from '../errors';
import { addDaysIso, isoDateSchema, localDate } from './dates';
import { displayName, getExerciseRow } from './exercises';
import { userLocale, userTimeZone } from './preferences';
import { audit } from './audit';
import { blockedEither, conflict, friendByPublicId, personOf, profileRow, publicIdSchema, requirePseudo } from './social';
import { consumeSocialRate } from './socialRate';

const shareNotFound = () => notFound('Partage introuvable.');

/** Noms des exercices du propriétaire (catalogue ou personnels), dans la langue du lecteur. */
function exerciseNames(db: Db, ownerId: number, viewerId: number): (id: string) => string {
  const lang = userLocale(db, viewerId);
  const cache = new Map<string, string>();
  return (id) => {
    let n = cache.get(id);
    if (n === undefined) {
      const row = getExerciseRow(db, ownerId, id);
      n = row ? displayName(row, lang) : id;
      cache.set(id, n);
    }
    return n;
  };
}

const categoriesSchema = z
  .array(z.enum(SHARE_CATEGORIES as [ShareCategory, ...ShareCategory[]], { error: 'Catégorie de partage inconnue.' }), {
    error: 'Catégories attendues.',
  })
  .min(1, 'Choisissez au moins une catégorie.')
  .max(SHARE_CATEGORIES.length, 'Catégories en double.')
  .transform((c) => SHARE_CATEGORIES.filter((k) => c.includes(k)));

export const shareInputSchema = z
  .object({ friend: publicIdSchema, categories: categoriesSchema, expires_on: isoDateSchema.nullable() })
  .strict();
export const shareUpdateSchema = z
  .object({ categories: categoriesSchema.optional(), expires_on: isoDateSchema.nullable().optional() })
  .strict();

interface ShareRow {
  id: number;
  owner_id: number;
  viewer_id: number;
  categories: string;
  status: 'pending' | 'active' | 'revoked' | 'declined' | 'ended';
  expires_on: string | null;
  created_at: string;
  accepted_at: string | null;
  ended_at: string | null;
}

const parseCategories = (json: string): ShareCategory[] => {
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? SHARE_CATEGORIES.filter((c) => v.includes(c)) : [];
  } catch {
    return [];
  }
};

/** Jour local du propriétaire (référence de l'expiration). */
const ownerToday = (db: Db, ownerId: number, now: Date, defaultTz: string) => localDate(now, userTimeZone(db, ownerId, defaultTz));

function effectiveStatus(db: Db, r: ShareRow, now: Date, defaultTz: string): ShareStatus {
  if ((r.status === 'active' || r.status === 'pending') && r.expires_on !== null && r.expires_on < ownerToday(db, r.owner_id, now, defaultTz)) {
    return 'expired';
  }
  return r.status;
}

function toShare(db: Db, r: ShareRow, other: number, now: Date, defaultTz: string): Share {
  const last = get<{ at: string | null }>(db, 'SELECT MAX(at) AS at FROM share_views WHERE share_id = ?', r.id)?.at ?? null;
  return {
    id: r.id,
    person: personOf(profileRow(db, other) ?? { public_id: '', pseudo: null }),
    categories: parseCategories(r.categories),
    status: effectiveStatus(db, r, now, defaultTz),
    expires_on: r.expires_on,
    created_at: r.created_at,
    accepted_at: r.accepted_at,
    ended_at: r.ended_at,
    last_viewed_at: last,
  };
}

function checkExpiry(db: Db, me: number, expires: string | null, now: Date, defaultTz: string): void {
  if (expires === null) return;
  const today = ownerToday(db, me, now, defaultTz);
  if (expires < today) throw badRequest('Date de fin du partage : aujourd’hui ou plus tard.');
  if (expires > addDaysIso(today, 366)) throw badRequest('Date de fin du partage : un an au plus.');
}

export function listShares(db: Db, me: number, now: Date, defaultTz: string): SharesOverview {
  const given = all<ShareRow>(db, 'SELECT * FROM shares WHERE owner_id = ? ORDER BY created_at DESC, id DESC LIMIT 100', me).map((r) =>
    toShare(db, r, r.viewer_id, now, defaultTz),
  );
  // Reçus : seulement en attente ou actifs (non expirés), propriétaire non bloqué.
  const received = all<ShareRow>(
    db,
    "SELECT * FROM shares WHERE viewer_id = ? AND status IN ('pending', 'active') ORDER BY created_at DESC, id DESC",
    me,
  )
    .filter((r) => !blockedEither(db, me, r.owner_id))
    .map((r) => toShare(db, r, r.owner_id, now, defaultTz))
    .filter((s) => s.status !== 'expired');
  return { given, received };
}

export function createShare(db: Db, me: number, input: z.infer<typeof shareInputSchema>, now: Date, defaultTz: string, ip: string): Share {
  const share = transaction(db, () => {
    requirePseudo(db, me);
    const friend = friendByPublicId(db, me, input.friend);
    checkExpiry(db, me, input.expires_on, now, defaultTz);
    const open = all<ShareRow>(
      db,
      "SELECT * FROM shares WHERE owner_id = ? AND viewer_id = ? AND status IN ('pending', 'active')",
      me,
      friend.user_id,
    ).filter((r) => effectiveStatus(db, r, now, defaultTz) !== 'expired');
    if (open.length > 0) throw conflict('Un partage est déjà en cours avec cette personne.');
    consumeSocialRate(db, me, 'share', now);
    const { lastInsertRowid } = run(
      db,
      "INSERT INTO shares (owner_id, viewer_id, categories, status, expires_on, created_at) VALUES (?, ?, ?, 'pending', ?, ?)",
      me,
      friend.user_id,
      JSON.stringify(input.categories),
      input.expires_on,
      now.toISOString(),
    );
    return toShare(db, get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ?', lastInsertRowid)!, friend.user_id, now, defaultTz);
  });
  audit(db, now, { event: 'share_created', userId: me, ip, details: { share: share.id, categories: share.categories.join(',') } });
  return share;
}

function ownedShare(db: Db, me: number, id: number): ShareRow {
  const r = get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ? AND owner_id = ?', id, me);
  if (!r) throw shareNotFound();
  return r;
}

export function updateShare(db: Db, me: number, id: number, patch: z.infer<typeof shareUpdateSchema>, now: Date, defaultTz: string): Share {
  const r = ownedShare(db, me, id);
  if (r.status !== 'pending' && r.status !== 'active') throw conflict('Ce partage est terminé.');
  if (patch.expires_on !== undefined) checkExpiry(db, me, patch.expires_on, now, defaultTz);
  run(
    db,
    'UPDATE shares SET categories = ?, expires_on = ? WHERE id = ?',
    patch.categories ? JSON.stringify(patch.categories) : r.categories,
    patch.expires_on === undefined ? r.expires_on : patch.expires_on,
    id,
  );
  return toShare(db, get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ?', id)!, r.viewer_id, now, defaultTz);
}

/** Révocation immédiate par le propriétaire (effective dès la requête suivante du destinataire). */
export function revokeShare(db: Db, me: number, id: number, now: Date, defaultTz: string, ip: string): Share {
  const r = ownedShare(db, me, id);
  if (r.status === 'pending' || r.status === 'active') {
    run(db, "UPDATE shares SET status = 'revoked', ended_at = ? WHERE id = ?", now.toISOString(), id);
    audit(db, now, { event: 'share_revoked', userId: me, ip, details: { share: id } });
  }
  return toShare(db, get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ?', id)!, r.viewer_id, now, defaultTz);
}

/** Suppression d'un partage terminé (et de son journal) par le propriétaire. */
export function deleteShare(db: Db, me: number, id: number, now: Date, defaultTz: string): void {
  const r = ownedShare(db, me, id);
  const status = effectiveStatus(db, r, now, defaultTz);
  if (status === 'pending' || status === 'active') throw conflict('Révoquez d’abord ce partage.');
  run(db, 'DELETE FROM shares WHERE id = ?', id);
}

export function shareViews(db: Db, me: number, id: number): ShareView[] {
  ownedShare(db, me, id);
  return all<ShareView>(db, 'SELECT at, category FROM share_views WHERE share_id = ? ORDER BY at DESC, id DESC LIMIT 500', id);
}

/** Partage reçu (destinataire = moi), propriétaire non bloqué ; sinon 404. */
function receivedShare(db: Db, me: number, id: number): ShareRow {
  const r = get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ? AND viewer_id = ?', id, me);
  if (!r || blockedEither(db, me, r.owner_id)) throw shareNotFound();
  return r;
}

export function acceptShare(db: Db, me: number, id: number, now: Date, defaultTz: string): Share {
  const r = receivedShare(db, me, id);
  if (r.status !== 'pending' || effectiveStatus(db, r, now, defaultTz) === 'expired') throw shareNotFound();
  run(db, "UPDATE shares SET status = 'active', accepted_at = ? WHERE id = ?", now.toISOString(), id);
  return toShare(db, get<ShareRow>(db, 'SELECT * FROM shares WHERE id = ?', id)!, r.owner_id, now, defaultTz);
}

export function declineShare(db: Db, me: number, id: number, now: Date): void {
  const r = receivedShare(db, me, id);
  if (r.status !== 'pending') throw shareNotFound();
  run(db, "UPDATE shares SET status = 'declined', ended_at = ? WHERE id = ?", now.toISOString(), id);
}

/** Le destinataire arrête de suivre un partage actif. */
export function endShare(db: Db, me: number, id: number, now: Date): void {
  const r = receivedShare(db, me, id);
  if (r.status !== 'active') throw shareNotFound();
  run(db, "UPDATE shares SET status = 'ended', ended_at = ? WHERE id = ?", now.toISOString(), id);
}

// ───────────── Lecture par le destinataire ─────────────

/** Consultations identiques (même partage, même catégorie) regroupées sur 60 s (rafraîchissements de page). */
const VIEW_DEDUP_MS = 60_000;

/**
 * Contrôle d'accès d'une lecture partagée, **à chaque requête** : partage du destinataire, actif, non expiré, sans
 * blocage, toujours amis, catégorie accordée. Sinon 404 (jamais 403). La consultation est journalisée.
 */
export function requireSharedAccess(
  db: Db,
  me: number,
  id: number,
  category: ShareCategory | null,
  now: Date,
  defaultTz: string,
): ShareRow {
  const r = receivedShare(db, me, id);
  if (r.status !== 'active' || effectiveStatus(db, r, now, defaultTz) !== 'active') throw shareNotFound();
  const [a, b] = r.owner_id < me ? [r.owner_id, me] : [me, r.owner_id];
  if (!get(db, 'SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?', a, b)) throw shareNotFound();
  if (category !== null) {
    if (!parseCategories(r.categories).includes(category)) throw shareNotFound();
    const since = new Date(now.getTime() - VIEW_DEDUP_MS).toISOString();
    if (!get(db, 'SELECT 1 FROM share_views WHERE share_id = ? AND category = ? AND at > ?', id, category, since)) {
      run(db, 'INSERT INTO share_views (share_id, at, category) VALUES (?, ?, ?)', id, now.toISOString(), category);
    }
  }
  return r;
}

export function sharedOverview(db: Db, me: number, id: number, now: Date, defaultTz: string): SharedOverview {
  const r = requireSharedAccess(db, me, id, null, now, defaultTz);
  return {
    id: r.id,
    owner: personOf(profileRow(db, r.owner_id) ?? { public_id: '', pseudo: null }),
    categories: parseCategories(r.categories),
    expires_on: r.expires_on,
  };
}

export const SHARED_TRAINING_DAYS = 60;

/** Entraînement partagé : séances terminées des 60 derniers jours (exercices, séries de travail) et cardio. Sans notes. */
export function sharedTraining(db: Db, me: number, id: number, now: Date, defaultTz: string): SharedTraining {
  const r = requireSharedAccess(db, me, id, 'training', now, defaultTz);
  const owner = r.owner_id;
  const tz = userTimeZone(db, owner, defaultTz);
  const since = new Date(now.getTime() - SHARED_TRAINING_DAYS * 86_400_000).toISOString();
  const workouts = all<{ id: string; name: string; started_at: string; ended_at: string | null }>(
    db,
    "SELECT id, name, started_at, ended_at FROM workouts WHERE user_id = ? AND status = 'done' AND started_at >= ? ORDER BY started_at DESC LIMIT 60",
    owner,
    since,
  );
  const names = exerciseNames(db, owner, me);
  const out: SharedTraining['workouts'] = workouts.map((w) => {
    const sets = all<{ exercise_id: string; reps: number | null; weight_kg: number | null; duration_s: number | null }>(
      db,
      `SELECT exercise_id, reps, weight_kg, duration_s FROM workout_sets
        WHERE workout_id = ? AND user_id = ? AND done = 1 AND is_warmup = 0 ORDER BY exercise_order, set_index`,
      w.id,
      owner,
    );
    const exercises: SharedTraining['workouts'][number]['exercises'] = [];
    for (const s of sets) {
      let ex = exercises[exercises.length - 1];
      const name = names(s.exercise_id);
      if (!ex || ex.name !== name) {
        ex = { name, sets: [] };
        exercises.push(ex);
      }
      ex.sets.push({ reps: s.reps, weight_kg: s.weight_kg, duration_s: s.duration_s ?? null });
    }
    const end = w.ended_at ? Date.parse(w.ended_at) : NaN;
    return {
      name: w.name,
      date: localDate(new Date(w.started_at), tz),
      duration_s: Number.isFinite(end) ? Math.max(0, Math.round((end - Date.parse(w.started_at)) / 1000)) : null,
      exercises,
    };
  });
  const cardio = all<{ activity: CardioActivity; date: string; duration_s: number; distance_m: number | null }>(
    db,
    'SELECT activity, date, duration_s, distance_m FROM cardio_sessions WHERE user_id = ? AND started_at >= ? ORDER BY started_at DESC LIMIT 60',
    owner,
    since,
  );
  return { workouts: out, cardio };
}

export const sharedRangeSchema = z
  .object({ from: isoDateSchema.optional(), to: isoDateSchema.optional() })
  .strict();

/** Nutrition partagée : jours du journal (31 jours au plus ; 7 derniers jours par défaut). */
export function sharedNutrition(
  db: Db,
  me: number,
  id: number,
  range: z.infer<typeof sharedRangeSchema>,
  now: Date,
  defaultTz: string,
): SharedNutrition {
  const r = requireSharedAccess(db, me, id, 'nutrition', now, defaultTz);
  const owner = r.owner_id;
  const today = localDate(now, userTimeZone(db, owner, defaultTz));
  const to = range.to ?? today;
  const from = range.from ?? addDaysIso(to, -6);
  if (from > to || addDaysIso(from, 31) <= to) throw badRequest('Période : 31 jours au plus.');
  const entries = all<{ date: string; meal: MealKey; name: string; quantity_g: number; kcal: number; protein_g: number; carbs_g: number; fat_g: number }>(
    db,
    `SELECT date, meal, name, quantity_g, kcal, protein_g, carbs_g, fat_g FROM diary_entries
      WHERE user_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC, id`,
    owner,
    from,
    to,
  );
  const water = all<{ date: string; ml: number }>(
    db,
    'SELECT date, SUM(ml) AS ml FROM water_entries WHERE user_id = ? AND date BETWEEN ? AND ? GROUP BY date',
    owner,
    from,
    to,
  );
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const days = new Map<string, SharedNutritionDay>();
  const day = (date: string) => {
    let d = days.get(date);
    if (!d) {
      d = { date, kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, water_ml: 0, entries: [] };
      days.set(date, d);
    }
    return d;
  };
  for (const e of entries) {
    const d = day(e.date);
    d.kcal = r1(d.kcal + e.kcal);
    d.protein_g = r1(d.protein_g + e.protein_g);
    d.carbs_g = r1(d.carbs_g + e.carbs_g);
    d.fat_g = r1(d.fat_g + e.fat_g);
    d.entries.push({ meal: e.meal, name: e.name, quantity_g: e.quantity_g, kcal: r1(e.kcal) });
  }
  for (const w of water) day(w.date).water_ml = r1(w.ml);
  return { days: [...days.values()].sort((a, b) => b.date.localeCompare(a.date)) };
}

export function sharedWeights(db: Db, me: number, id: number, now: Date, defaultTz: string): SharedWeights {
  const r = requireSharedAccess(db, me, id, 'weight', now, defaultTz);
  return { weights: all(db, 'SELECT date, weight_kg FROM weights WHERE user_id = ? ORDER BY date DESC LIMIT 365', r.owner_id) };
}

export function sharedMeasurements(db: Db, me: number, id: number, now: Date, defaultTz: string): SharedMeasurements {
  const r = requireSharedAccess(db, me, id, 'measurements', now, defaultTz);
  return {
    measurements: all(
      db,
      `SELECT date, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, neck_cm, body_fat_pct FROM measurements
        WHERE user_id = ? ORDER BY date DESC LIMIT 365`,
      r.owner_id,
    ),
  };
}
