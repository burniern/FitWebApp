/**
 * Cache hors ligne du coach (IndexedDB via le même stockage que la séance en cours) : matériel (lieux + équipements)
 * et dernière performance connue par exercice. Permet de calculer les suggestions localement pendant une séance
 * sans réseau (docs/COACH.md §6). Effacé à la déconnexion avec le reste des données locales.
 */
import type { GymLocation, LastPerformance } from '@shared/types';
import { defaultKV, type KV } from './workoutStore';

export const GEAR_KEY = 'coach-gear';
export const LAST_KEY = 'coach-last';
/** Nombre maximal d'exercices dont la dernière performance est gardée. */
export const MAX_LAST_ENTRIES = 300;

let storage: KV = defaultKV();
let lastCache: Record<string, LastPerformance | null> | null = null;

/** Tests : stockage mémoire neuf. */
export function resetCoachCache(kv?: KV): void {
  storage = kv ?? defaultKV();
  lastCache = null;
}

export async function saveGear(locations: GymLocation[]): Promise<void> {
  try {
    await storage.set(GEAR_KEY, locations);
  } catch {
    /* stockage indisponible : ignoré */
  }
}

export async function loadGear(): Promise<GymLocation[] | null> {
  try {
    return (await storage.get<GymLocation[]>(GEAR_KEY)) ?? null;
  } catch {
    return null;
  }
}

async function lastMap(): Promise<Record<string, LastPerformance | null>> {
  if (lastCache) return lastCache;
  try {
    lastCache = (await storage.get<Record<string, LastPerformance | null>>(LAST_KEY)) ?? {};
  } catch {
    lastCache = {};
  }
  return lastCache;
}

export async function saveLast(exerciseId: string, last: LastPerformance | null): Promise<void> {
  const map = { ...(await lastMap()) };
  delete map[exerciseId];
  map[exerciseId] = last;
  const keys = Object.keys(map);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAX_LAST_ENTRIES))) delete map[k];
  lastCache = map;
  try {
    await storage.set(LAST_KEY, map);
  } catch {
    /* ignoré */
  }
}

/** Dernière performance en cache (undefined : jamais vue). */
export async function loadLast(exerciseId: string): Promise<LastPerformance | null | undefined> {
  const map = await lastMap();
  return exerciseId in map ? map[exerciseId] : undefined;
}

export async function wipeCoachCache(): Promise<void> {
  lastCache = null;
  await Promise.all([storage.del(GEAR_KEY).catch(() => undefined), storage.del(LAST_KEY).catch(() => undefined)]);
}
