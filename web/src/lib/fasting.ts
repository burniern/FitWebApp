/**
 * Jeûne intermittent côté client (phase 19) : le jeûne en cours est aussi gardé dans le stockage local, pour que le
 * minuteur survive à un rechargement et fonctionne hors ligne. Synchronisation idempotente : le `client_id` (UUID)
 * est envoyé au démarrage, un rejeu renvoie le même jeûne ; une fin notée hors ligne est envoyée ensuite.
 */
import type { Fast, FastPreset, FastStartRequest } from '@shared/types';
import { FAST_MAX_MINUTES, FAST_MIN_MINUTES, FAST_PRESETS } from '@shared/nutritionPlus';
import { isApiError } from '../api/client';

export const FAST_STORAGE_KEY = 'fw-fast';
export const FAST_PRESET_LIST: readonly FastPreset[] = ['12:12', '14:10', '16:8', '18:6', 'custom'];
export const DEFAULT_PRESET: FastPreset = '16:8';

export interface LocalFast {
  client_id: string;
  /** Identifiant serveur une fois synchronisé. */
  id: number | null;
  started_at: string;
  target_minutes: number;
  preset: FastPreset;
  notify: boolean;
  /** Fin notée localement, pas encore envoyée. */
  ended_at: string | null;
}

/** Minutes cibles d'un préréglage ; `custom` : heures saisies, bornées (1 h à 72 h). */
export function presetMinutes(preset: FastPreset, customHours: number | null): number | null {
  if (preset !== 'custom') return FAST_PRESETS[preset];
  if (customHours === null || !Number.isFinite(customHours)) return null;
  const m = Math.round(customHours * 60);
  return m >= FAST_MIN_MINUTES && m <= FAST_MAX_MINUTES ? m : null;
}

export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Repli (anciens navigateurs) : UUID v4 à partir de getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const isIso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));

export function loadLocalFast(s: Storage | null = storage()): LocalFast | null {
  try {
    const raw = s?.getItem(FAST_STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<LocalFast>;
    if (typeof v.client_id !== 'string' || !isIso(v.started_at) || typeof v.target_minutes !== 'number') return null;
    if (!FAST_PRESET_LIST.includes(v.preset as FastPreset)) return null;
    return {
      client_id: v.client_id,
      id: typeof v.id === 'number' ? v.id : null,
      started_at: v.started_at,
      target_minutes: v.target_minutes,
      preset: v.preset as FastPreset,
      notify: v.notify === true,
      ended_at: isIso(v.ended_at) ? v.ended_at : null,
    };
  } catch {
    return null;
  }
}

export function saveLocalFast(f: LocalFast | null, s: Storage | null = storage()): void {
  try {
    if (f) s?.setItem(FAST_STORAGE_KEY, JSON.stringify(f));
    else s?.removeItem(FAST_STORAGE_KEY);
  } catch {
    // Stockage indisponible (navigation privée) : le minuteur reste en mémoire et sur le serveur.
  }
}

export function localFromServer(f: Fast): LocalFast {
  return {
    client_id: f.client_id,
    id: f.id,
    started_at: f.started_at,
    target_minutes: f.target_minutes,
    preset: f.preset,
    notify: f.notify,
    ended_at: f.ended_at,
  };
}

export interface FastSyncApi {
  start: (req: FastStartRequest) => Promise<Fast>;
  end: (id: number, endedAt: string) => Promise<Fast>;
}

/**
 * Envoie au serveur ce qui n'y est pas encore (démarrage puis fin). Renvoie l'état local à garder : `null` quand le
 * jeûne est terminé et synchronisé. Une erreur réseau laisse l'état local inchangé (nouvel essai plus tard).
 */
export async function syncLocalFast(local: LocalFast, apiFns: FastSyncApi): Promise<LocalFast | null> {
  let cur = local;
  if (cur.id === null) {
    const fast = await apiFns.start({
      client_id: cur.client_id,
      started_at: cur.started_at,
      target_minutes: cur.target_minutes,
      preset: cur.preset,
      notify: cur.notify,
    });
    cur = { ...cur, id: fast.id };
    if (fast.ended_at) return null;
  }
  if (cur.ended_at && cur.id !== null) {
    try {
      await apiFns.end(cur.id, cur.ended_at);
    } catch (e) {
      // Déjà terminé (autre appareil) ou supprimé : rien à rejouer.
      if (!(isApiError(e) && (e.status === 409 || e.status === 404))) throw e;
    }
    return null;
  }
  return cur;
}

/** Durée lisible « 15 h 32 min » à partir de minutes (format court, sans unité ambiguë). */
export function splitMinutes(total: number): { hours: number; minutes: number } {
  const t = Math.max(0, Math.floor(total));
  return { hours: Math.floor(t / 60), minutes: t % 60 };
}

/** Valeur d'un champ `datetime-local` (heure locale de l'appareil) ↔ ISO 8601. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function fromLocalInput(v: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return null;
  const d = new Date(v);
  return Number.isFinite(d.getTime()) ? d.toISOString() : null;
}
