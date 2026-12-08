/**
 * Cardio (phase 18, docs/CARDIO.md) — logique pure, sans dépendance : allure, vitesse, intensité, énergie estimée par
 * MET, records et résumés hebdomadaires. Stockage et calculs en métrique (mètres, secondes, kg, kcal) ; la conversion
 * en miles se fait à l'affichage.
 *
 * Énergie : kcal ≈ MET × poids (kg) × durée (h) (1 MET ≈ 1 kcal/kg/h). Les MET viennent du Compendium of Physical
 * Activities (Ainsworth et al., 2011 ; mise à jour 2024, Herrmann et al.), arrondis ; voir la table commentée dans
 * docs/CARDIO.md. C'est une ESTIMATION (±20 % et plus selon la personne) : toujours affichée comme telle.
 */
import type { CardioActivity, CardioPaceDistance, CardioRecords, CardioWeek } from './types';

export const METERS_PER_MILE = 1609.344;
export const METERS_PER_FOOT = 0.3048;
export const MAX_CARDIO_DURATION_S = 86_400;
export const MAX_CARDIO_DISTANCE_M = 1_000_000;
export const MAX_CARDIO_ELEVATION_M = 20_000;

export type CardioIntensity = 'light' | 'moderate' | 'vigorous' | 'very_vigorous';

/** Façon d'afficher le rythme : allure par km (ou mile), allure par 100 m (natation), vitesse (vélo). */
export type CardioRateKind = 'pace' | 'pace100' | 'speed';

export function rateKind(activity: CardioActivity): CardioRateKind {
  if (activity === 'ride_outdoor' || activity === 'ride_indoor') return 'speed';
  if (activity === 'swim') return 'pace100';
  return 'pace';
}

/** Activités dont la distance a un sens (home trainer, rameur, elliptique : distance affichée par la machine, facultative). */
export const DISTANCE_ACTIVITIES: ReadonlySet<CardioActivity> = new Set(['run', 'ride_outdoor', 'ride_indoor', 'walk', 'hike', 'swim', 'row', 'elliptical', 'other']);
/** Activités pour lesquelles le dénivelé est proposé. */
export const ELEVATION_ACTIVITIES: ReadonlySet<CardioActivity> = new Set(['run', 'ride_outdoor', 'walk', 'hike']);
/** Records d'allure sur 1 / 5 / 10 km : course, marche, randonnée. */
export const PACE_RECORD_ACTIVITIES: ReadonlySet<CardioActivity> = new Set(['run', 'walk', 'hike']);
export const PACE_RECORD_DISTANCES: ReadonlyArray<CardioPaceDistance> = ['1000', '5000', '10000'];

// ───────────── Allure et vitesse ─────────────

/** Allure en secondes par km ; null sans distance exploitable (< 10 m). */
export function paceSecondsPerKm(distanceM: number | null | undefined, durationS: number): number | null {
  if (!distanceM || distanceM < 10 || !(durationS > 0)) return null;
  return durationS / (distanceM / 1000);
}

/** Allure en secondes par mile. */
export function paceSecondsPerMile(distanceM: number | null | undefined, durationS: number): number | null {
  const p = paceSecondsPerKm(distanceM, durationS);
  return p === null ? null : p * (METERS_PER_MILE / 1000);
}

/** Vitesse en km/h ; null sans distance. */
export function speedKmh(distanceM: number | null | undefined, durationS: number): number | null {
  if (!distanceM || distanceM <= 0 || !(durationS > 0)) return null;
  return distanceM / 1000 / (durationS / 3600);
}

/** Vitesse en mi/h. */
export function speedMph(distanceM: number | null | undefined, durationS: number): number | null {
  const v = speedKmh(distanceM, durationS);
  return v === null ? null : v / (METERS_PER_MILE / 1000);
}

/** « 5:07 » (minutes:secondes) pour une allure en secondes ; « 1:02:03 » au-delà d'une heure. */
export function formatPaceClock(seconds: number): string {
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

// ───────────── Intensité et MET ─────────────

/** Effort ressenti (RPE 1–10) → intensité ; null → modérée. */
export function intensityFromRpe(rpe: number | null | undefined): CardioIntensity {
  if (rpe == null) return 'moderate';
  if (rpe <= 3) return 'light';
  if (rpe <= 6) return 'moderate';
  if (rpe <= 8) return 'vigorous';
  return 'very_vigorous';
}

/** Paliers de vitesse (km/h, MET) : le dernier palier dont la vitesse est atteinte s'applique. */
type SpeedTable = ReadonlyArray<readonly [number, number]>;

/**
 * Course à pied (Compendium, rubrique « running ») : 6,4 km/h → 6,0 ; 8,0 → 8,3 ; 9,7 → 9,8 ; 11,3 → 11,0 ;
 * 12,9 → 11,8 ; 14,5 → 12,8 ; 16,1 → 14,5 ; 17,7 → 16,0 ; 19,3 → 19,0 ; 22,5 → 23,0.
 */
const RUN_SPEED: SpeedTable = [
  [0, 6.0],
  [8.0, 8.3],
  [8.4, 9.0],
  [9.7, 9.8],
  [10.8, 10.5],
  [11.3, 11.0],
  [12.1, 11.5],
  [12.9, 11.8],
  [13.8, 12.3],
  [14.5, 12.8],
  [16.1, 14.5],
  [17.7, 16.0],
  [19.3, 19.0],
  [20.9, 19.8],
  [22.5, 23.0],
];
/** Marche (rubrique « walking ») : < 3,2 km/h → 2,0 ; 3,2 → 2,8 ; 4,0 → 3,0 ; 4,8 → 3,5 ; 5,6 → 4,3 ; 6,4 → 5,0 ; 7,2 → 7,0 ; 8,0 → 8,3. */
const WALK_SPEED: SpeedTable = [
  [0, 2.0],
  [3.2, 2.8],
  [4.0, 3.0],
  [4.8, 3.5],
  [5.6, 4.3],
  [6.4, 5.0],
  [7.2, 7.0],
  [8.0, 8.3],
];
/** Vélo extérieur (rubrique « bicycling ») : < 16 km/h → 4,0 ; 16 → 6,8 ; 19,3 → 8,0 ; 22,5 → 10,0 ; 25,7 → 12,0 ; 32,2 → 15,8. */
const RIDE_SPEED: SpeedTable = [
  [0, 4.0],
  [16.1, 6.8],
  [19.3, 8.0],
  [22.5, 10.0],
  [25.7, 12.0],
  [32.2, 15.8],
];

/** MET selon l'intensité quand la vitesse n'est pas utilisable (pas de distance, home trainer, natation…). */
export const MET_BY_INTENSITY: Readonly<Record<CardioActivity, Readonly<Record<CardioIntensity, number>>>> = {
  run: { light: 7.0, moderate: 8.0, vigorous: 11.0, very_vigorous: 12.8 },
  ride_outdoor: { light: 5.8, moderate: 7.5, vigorous: 10.0, very_vigorous: 12.0 },
  ride_indoor: { light: 4.8, moderate: 6.8, vigorous: 8.8, very_vigorous: 11.0 },
  walk: { light: 2.8, moderate: 3.5, vigorous: 5.0, very_vigorous: 6.3 },
  hike: { light: 5.3, moderate: 6.0, vigorous: 7.8, very_vigorous: 7.8 },
  swim: { light: 5.8, moderate: 7.0, vigorous: 9.8, very_vigorous: 10.0 },
  row: { light: 4.8, moderate: 7.0, vigorous: 8.5, very_vigorous: 12.0 },
  elliptical: { light: 4.0, moderate: 5.0, vigorous: 6.5, very_vigorous: 7.5 },
  other: { light: 3.0, moderate: 4.5, vigorous: 7.0, very_vigorous: 8.0 },
};

const SPEED_TABLES: Partial<Record<CardioActivity, SpeedTable>> = { run: RUN_SPEED, walk: WALK_SPEED, ride_outdoor: RIDE_SPEED };

function fromSpeed(table: SpeedTable, kmh: number): number {
  let met = table[0]![1];
  for (const [speed, value] of table) if (kmh >= speed - 1e-9) met = value;
  return met;
}

export interface MetInput {
  activity: CardioActivity;
  duration_s: number;
  distance_m?: number | null;
  rpe?: number | null;
  elevation_m?: number | null;
}

/**
 * MET retenu : vitesse moyenne pour la course, la marche et le vélo extérieur (si la distance est connue), sinon
 * effort ressenti (RPE). Randonnée et marche : un dénivelé positif ≥ 60 m par km fait passer à l'intensité
 * supérieure (montée). Résultat arrondi à 0,1.
 */
export function metFor(input: MetInput): number {
  const table = SPEED_TABLES[input.activity];
  const kmh = speedKmh(input.distance_m, input.duration_s);
  let met: number;
  if (table && kmh !== null) {
    met = fromSpeed(table, kmh);
  } else {
    let intensity = intensityFromRpe(input.rpe);
    const climb = input.elevation_m && input.distance_m && input.distance_m > 0 ? input.elevation_m / (input.distance_m / 1000) : 0;
    if ((input.activity === 'hike' || input.activity === 'walk') && climb >= 60 && intensity !== 'very_vigorous') {
      intensity = intensity === 'light' ? 'moderate' : intensity === 'moderate' ? 'vigorous' : 'very_vigorous';
    }
    met = MET_BY_INTENSITY[input.activity][intensity];
  }
  return Math.round(met * 10) / 10;
}

/** Énergie estimée (kcal, entier) = MET × poids × heures ; null sans poids. */
export function estimateEnergyKcal(met: number, weightKg: number | null | undefined, durationS: number): number | null {
  if (!weightKg || weightKg <= 0 || !(durationS > 0)) return null;
  return Math.round(met * weightKg * (durationS / 3600));
}

// ───────────── Records ─────────────

export interface CardioRecordInput {
  id: string;
  activity: CardioActivity;
  date: string;
  started_at: string;
  duration_s: number;
  distance_m: number | null;
}

/**
 * Records par activité : distance la plus longue, durée la plus longue, meilleure allure moyenne d'une séance d'au
 * moins 1 / 5 / 10 km (course, marche, randonnée). À égalité, la séance la plus ancienne garde le record.
 */
export function cardioRecords(sessions: ReadonlyArray<CardioRecordInput>): CardioRecords[] {
  const sorted = [...sessions].sort((a, b) => a.started_at.localeCompare(b.started_at) || a.id.localeCompare(b.id));
  const map = new Map<CardioActivity, CardioRecords>();
  for (const s of sorted) {
    let r = map.get(s.activity);
    if (!r) {
      r = { activity: s.activity, sessions: 0, longest_distance: null, longest_duration: null, best_pace: {} };
      map.set(s.activity, r);
    }
    r.sessions++;
    if (s.distance_m && s.distance_m > 0 && (!r.longest_distance || s.distance_m > r.longest_distance.distance_m)) {
      r.longest_distance = { session_id: s.id, date: s.date, distance_m: s.distance_m };
    }
    if (!r.longest_duration || s.duration_s > r.longest_duration.duration_s) {
      r.longest_duration = { session_id: s.id, date: s.date, duration_s: s.duration_s };
    }
    if (PACE_RECORD_ACTIVITIES.has(s.activity)) {
      const pace = paceSecondsPerKm(s.distance_m, s.duration_s);
      if (pace !== null) {
        for (const d of PACE_RECORD_DISTANCES) {
          if ((s.distance_m ?? 0) + 1e-6 < Number(d)) continue;
          const best = r.best_pace[d];
          if (!best || pace < best.pace_s_per_km - 1e-9) r.best_pace[d] = { session_id: s.id, date: s.date, pace_s_per_km: Math.round(pace * 10) / 10 };
        }
      }
    }
  }
  return [...map.values()];
}

/**
 * Records battus par une séance (comparée aux séances antérieures de la même activité) : clés 'distance',
 * 'duration', 'pace_1000', 'pace_5000', 'pace_10000'. Une première séance ne bat aucun record.
 */
export function recordsBeatenBy(session: CardioRecordInput, previous: ReadonlyArray<CardioRecordInput>): string[] {
  const before = previous.filter((p) => p.activity === session.activity && p.id !== session.id && p.started_at <= session.started_at);
  if (before.length === 0) return [];
  const [rec] = cardioRecords(before);
  if (!rec) return [];
  const out: string[] = [];
  if (session.distance_m && rec.longest_distance && session.distance_m > rec.longest_distance.distance_m) out.push('distance');
  if (rec.longest_duration && session.duration_s > rec.longest_duration.duration_s) out.push('duration');
  const pace = PACE_RECORD_ACTIVITIES.has(session.activity) ? paceSecondsPerKm(session.distance_m, session.duration_s) : null;
  if (pace !== null) {
    for (const d of PACE_RECORD_DISTANCES) {
      const best = rec.best_pace[d];
      if ((session.distance_m ?? 0) + 1e-6 >= Number(d) && best && pace < best.pace_s_per_km - 1e-9) out.push(`pace_${d}`);
    }
  }
  return out;
}

// ───────────── Semaines ─────────────

const DAY_MS = 86_400_000;
const addDays = (date: string, n: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** Lundi de la semaine (ISO) contenant `date` ('YYYY-MM-DD'). */
export function weekStart(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((dow + 6) % 7));
}

/**
 * Résumé des `weeks` dernières semaines jusqu'à celle de `today` incluse (semaines vides comprises), du plus ancien
 * au plus récent.
 */
export function weeklySummary(
  sessions: ReadonlyArray<{ date: string; duration_s: number; distance_m: number | null; energy_kcal: number | null }>,
  today: string,
  weeks: number,
): CardioWeek[] {
  const last = weekStart(today);
  const out: CardioWeek[] = [];
  const index = new Map<string, CardioWeek>();
  for (let i = Math.max(1, weeks) - 1; i >= 0; i--) {
    const w: CardioWeek = { week_start: addDays(last, -7 * i), sessions: 0, duration_s: 0, distance_m: 0, energy_kcal: 0 };
    out.push(w);
    index.set(w.week_start, w);
  }
  for (const s of sessions) {
    const w = index.get(weekStart(s.date));
    if (!w) continue;
    w.sessions++;
    w.duration_s += s.duration_s;
    w.distance_m += s.distance_m ?? 0;
    w.energy_kcal += s.energy_kcal ?? 0;
  }
  for (const w of out) w.distance_m = Math.round(w.distance_m);
  return out;
}
