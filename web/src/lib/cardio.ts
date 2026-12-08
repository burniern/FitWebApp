/**
 * Cardio côté client (phase 18) : affichage des allures / vitesses dans les unités de l'utilisateur, file de
 * synchronisation hors ligne (IndexedDB, `PUT /api/cardio/:id` idempotent rejoué au retour du réseau) et
 * chronomètre simple qui survit au rechargement (localStorage). Calculs partagés : shared/cardio.ts.
 */
import { useSyncExternalStore } from 'react';
import type { CardioActivity, CardioSession, CardioSessionInput } from '@shared/types';
import {
  estimateEnergyKcal,
  formatPaceClock,
  metFor,
  paceSecondsPerKm,
  paceSecondsPerMile,
  rateKind,
  speedKmh,
  speedMph,
} from '@shared/cardio';
import { api, errorMessage, isApiError } from '../api/client';
import i18n from '../i18n';
import { formatNumber, todayISO } from './format';
import { getUnitPreferences, type UnitPreferences } from './units';
import { defaultKV, memoryKV, type KV } from './workoutStore';

// ───────────── Affichage ─────────────

/** Ordre d'affichage des activités (sélecteurs). */
export const CARDIO_ORDER: ReadonlyArray<CardioActivity> = ['run', 'walk', 'ride_outdoor', 'ride_indoor', 'hike', 'swim', 'row', 'elliptical', 'other'];

export const activityLabel = (a: CardioActivity): string => i18n.t(`training:cardio.activity.${a}`);

const YARDS_PER_METER = 1 / 0.9144;

/**
 * Allure ou vitesse d'une séance dans les unités de l'utilisateur : « 5:30 /km », « 8:51 /mi », « 2:05 /100 m »
 * (natation), « 28,4 km/h » (vélo). null sans distance.
 */
export function formatCardioRate(
  activity: CardioActivity,
  distanceM: number | null | undefined,
  durationS: number,
  u: UnitPreferences = getUnitPreferences(),
): string | null {
  const imperial = u.system === 'imperial';
  switch (rateKind(activity)) {
    case 'speed': {
      const v = imperial ? speedMph(distanceM, durationS) : speedKmh(distanceM, durationS);
      return v === null ? null : `${formatNumber(v, 1)} ${imperial ? 'mph' : 'km/h'}`;
    }
    case 'pace100': {
      if (!distanceM || distanceM <= 0) return null;
      const per100 = imperial ? (durationS / (distanceM * YARDS_PER_METER)) * 100 : (durationS / distanceM) * 100;
      return `${formatPaceClock(per100)} /100 ${imperial ? 'yd' : 'm'}`;
    }
    case 'pace': {
      const p = imperial ? paceSecondsPerMile(distanceM, durationS) : paceSecondsPerKm(distanceM, durationS);
      return p === null ? null : `${formatPaceClock(p)} /${imperial ? 'mi' : 'km'}`;
    }
  }
}

/** Allure stockée en s/km (records) affichée dans l'unité de l'utilisateur. */
export function formatPacePerKm(secondsPerKm: number, u: UnitPreferences = getUnitPreferences()): string {
  const imperial = u.system === 'imperial';
  return `${formatPaceClock(imperial ? secondsPerKm * 1.609344 : secondsPerKm)} /${imperial ? 'mi' : 'km'}`;
}

/** Libellé « Allure » / « Vitesse » selon l'activité. */
export const rateLabel = (activity: CardioActivity): string =>
  i18n.t(rateKind(activity) === 'speed' ? 'training:cardio.speed' : 'training:cardio.pace');

/** Séance locale (en attente de synchronisation) construite à partir de la saisie : MET calculé, énergie inconnue. */
export function localCardioSession(id: string, input: CardioSessionInput, nowIso: string, weightKg: number | null = null): CardioSession {
  const met = metFor(input);
  return {
    id,
    activity: input.activity,
    started_at: input.started_at,
    date: todayISO(new Date(input.started_at)),
    duration_s: input.duration_s,
    distance_m: input.distance_m ?? null,
    elevation_m: input.elevation_m ?? null,
    avg_hr: input.avg_hr ?? null,
    rpe: input.rpe ?? null,
    notes: input.notes ?? null,
    met,
    energy_kcal: estimateEnergyKcal(met, weightKg, input.duration_s),
    created_at: nowIso,
    updated_at: nowIso,
  };
}

// ───────────── File hors ligne ─────────────

export const CARDIO_QUEUE_KEY = 'cardio-sync-queue';

export type CardioQueueItem =
  | { kind: 'upsert'; id: string; input: CardioSessionInput; local: CardioSession }
  | { kind: 'delete'; id: string };

export interface CardioStoreSnapshot {
  loaded: boolean;
  /** Séances saisies sur l'appareil, pas encore acceptées par le serveur. */
  pending: CardioSession[];
  /** Séances supprimées sur l'appareil (à masquer des listes du serveur). */
  deleted: string[];
  queueLength: number;
  lastError: string | null;
}

export interface SaveResult {
  /** Réponse du serveur (records battus…), null si la séance reste en file (hors ligne). */
  saved: CardioSession | null;
  queued: boolean;
}

function isRetryable(e: unknown): boolean {
  if (!isApiError(e)) return true;
  return e.code === 'NETWORK' || e.status === 0 || e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500;
}

export class CardioStore {
  private storage: KV;
  private queue: CardioQueueItem[] = [];
  private loaded = false;
  private lastError: string | null = null;
  private initPromise: Promise<void> | null = null;
  private processing: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: CardioStoreSnapshot;
  private detach: (() => void) | null = null;
  /** Appelé après chaque synchronisation réussie (invalidation des requêtes React Query). */
  onSynced: (() => void) | null = null;

  constructor(storage?: KV) {
    this.storage = storage ?? defaultKV();
    this.snapshot = this.build();
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): CardioStoreSnapshot => this.snapshot;

  private build(): CardioStoreSnapshot {
    return {
      loaded: this.loaded,
      pending: this.queue.flatMap((q) => (q.kind === 'upsert' ? [q.local] : [])),
      deleted: this.queue.flatMap((q) => (q.kind === 'delete' ? [q.id] : [])),
      queueLength: this.queue.length,
      lastError: this.lastError,
    };
  }

  private emit(): void {
    this.snapshot = this.build();
    for (const l of this.listeners) l();
  }

  private persist(): Promise<void> {
    return (this.queue.length ? this.storage.set(CARDIO_QUEUE_KEY, this.queue) : this.storage.del(CARDIO_QUEUE_KEY)).catch(() => undefined);
  }

  /** Charge la file persistée et rejoue au retour du réseau / au premier plan. */
  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = (async () => {
        const saved = await this.storage.get<CardioQueueItem[]>(CARDIO_QUEUE_KEY).catch(() => undefined);
        if (Array.isArray(saved) && saved.length) {
          const ids = new Set(this.queue.map((q) => q.id));
          this.queue = [...saved.filter((q) => !ids.has(q.id)), ...this.queue];
        }
        this.loaded = true;
        this.emit();
        if (typeof window !== 'undefined' && !this.detach) {
          const onOnline = () => void this.flush();
          const onVisible = () => {
            if (document.visibilityState === 'visible') void this.flush();
          };
          window.addEventListener('online', onOnline);
          document.addEventListener('visibilitychange', onVisible);
          this.detach = () => {
            window.removeEventListener('online', onOnline);
            document.removeEventListener('visibilitychange', onVisible);
          };
        }
        void this.flush();
      })();
    }
    return this.initPromise;
  }

  /** Dernière action gagnante par séance (une modification remplace la précédente, une suppression aussi). */
  private enqueue(item: CardioQueueItem): void {
    this.queue = [...this.queue.filter((q) => q.id !== item.id), item];
    void this.persist();
    this.emit();
  }

  /** Enregistre une séance (création ou modification) : envoi immédiat, sinon mise en file. */
  async save(id: string, input: CardioSessionInput, local: CardioSession): Promise<SaveResult> {
    await this.init();
    this.enqueue({ kind: 'upsert', id, input, local });
    await this.flush();
    const still = this.queue.some((q) => q.id === id);
    return { saved: still ? null : (this.results.get(id) ?? null), queued: still };
  }

  async remove(id: string): Promise<boolean> {
    await this.init();
    this.enqueue({ kind: 'delete', id });
    await this.flush();
    return !this.queue.some((q) => q.id === id);
  }

  private results = new Map<string, CardioSession>();

  /** Rejoue la file dans l'ordre ; s'arrête à la première erreur transitoire. */
  flush(): Promise<void> {
    if (this.processing) return this.processing;
    this.processing = (async () => {
      let synced = false;
      while (this.queue.length) {
        const item = this.queue[0]!;
        try {
          if (item.kind === 'upsert') {
            const saved = await api<CardioSession>('PUT', `/api/cardio/${item.id}`, item.input);
            this.results.set(item.id, saved);
          } else {
            try {
              await api('DELETE', `/api/cardio/${item.id}`);
            } catch (e) {
              if (!(isApiError(e) && e.status === 404)) throw e; // déjà supprimée : rien à rejouer
            }
          }
          this.lastError = null;
          synced = true;
        } catch (e) {
          if (isRetryable(e)) {
            this.lastError = null;
            break;
          }
          // Erreur définitive (validation…) : la saisie est abandonnée, message conservé pour l'écran.
          this.lastError = errorMessage(e);
        }
        if (this.queue[0] === item) this.queue.shift();
        else this.queue = this.queue.filter((q) => q !== item);
        await this.persist();
        this.emit();
      }
      this.emit();
      if (synced) this.onSynced?.();
    })().finally(() => {
      this.processing = null;
    });
    return this.processing;
  }

  /** Déconnexion : efface la file de l'utilisateur. */
  async wipe(): Promise<void> {
    if (this.processing) await this.processing.catch(() => undefined);
    this.queue = [];
    this.results.clear();
    this.lastError = null;
    await this.storage.del(CARDIO_QUEUE_KEY).catch(() => undefined);
    this.emit();
  }

  /** Tests : stockage neuf. */
  async reset(storage?: KV): Promise<void> {
    this.detach?.();
    this.detach = null;
    if (this.processing) await this.processing.catch(() => undefined);
    this.storage = storage ?? memoryKV();
    this.queue = [];
    this.results.clear();
    this.loaded = false;
    this.lastError = null;
    this.initPromise = null;
    this.emit();
  }
}

export const cardioStore = new CardioStore();

export function useCardioStore(): CardioStoreSnapshot {
  return useSyncExternalStore(cardioStore.subscribe, cardioStore.getSnapshot, cardioStore.getSnapshot);
}

// ───────────── Chronomètre ─────────────

export const STOPWATCH_KEY = 'cardio-stopwatch';

export interface StopwatchState {
  activity: CardioActivity;
  /** Début de la séance (ISO). */
  started_at: string;
  /** Temps cumulé des périodes terminées (ms). */
  accumulated_ms: number;
  /** Début de la période en cours (epoch ms), null si en pause. */
  running_since: number | null;
}

function safeLocal(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readStopwatch(): StopwatchState | null {
  try {
    const raw = safeLocal()?.getItem(STOPWATCH_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<StopwatchState>;
    if (typeof v.activity !== 'string' || typeof v.started_at !== 'string' || typeof v.accumulated_ms !== 'number') return null;
    return { activity: v.activity as CardioActivity, started_at: v.started_at, accumulated_ms: v.accumulated_ms, running_since: typeof v.running_since === 'number' ? v.running_since : null };
  } catch {
    return null;
  }
}

const stopwatchListeners = new Set<() => void>();
let stopwatchCache: StopwatchState | null | undefined;

function writeStopwatch(s: StopwatchState | null): void {
  try {
    if (s) safeLocal()?.setItem(STOPWATCH_KEY, JSON.stringify(s));
    else safeLocal()?.removeItem(STOPWATCH_KEY);
  } catch {
    // stockage indisponible : le chronomètre reste en mémoire
  }
  stopwatchCache = s;
  for (const l of stopwatchListeners) l();
}

export function getStopwatch(): StopwatchState | null {
  if (stopwatchCache === undefined) stopwatchCache = readStopwatch();
  return stopwatchCache;
}

/** Temps écoulé (secondes entières) à l'instant `now`. */
export function stopwatchElapsed(s: StopwatchState, now: number = Date.now()): number {
  const running = s.running_since !== null ? Math.max(0, now - s.running_since) : 0;
  return Math.floor((s.accumulated_ms + running) / 1000);
}

export const stopwatch = {
  start(activity: CardioActivity, now: number = Date.now()): void {
    writeStopwatch({ activity, started_at: new Date(now).toISOString(), accumulated_ms: 0, running_since: now });
  },
  pause(now: number = Date.now()): void {
    const s = getStopwatch();
    if (!s || s.running_since === null) return;
    writeStopwatch({ ...s, accumulated_ms: s.accumulated_ms + Math.max(0, now - s.running_since), running_since: null });
  },
  resume(now: number = Date.now()): void {
    const s = getStopwatch();
    if (!s || s.running_since !== null) return;
    writeStopwatch({ ...s, running_since: now });
  },
  setActivity(activity: CardioActivity): void {
    const s = getStopwatch();
    if (s) writeStopwatch({ ...s, activity });
  },
  clear(): void {
    writeStopwatch(null);
  },
};

function subscribeStopwatch(l: () => void): () => void {
  stopwatchListeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STOPWATCH_KEY) {
      stopwatchCache = readStopwatch();
      l();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    stopwatchListeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

export function useStopwatch(): StopwatchState | null {
  return useSyncExternalStore(subscribeStopwatch, getStopwatch, getStopwatch);
}

/** Tests / déconnexion : oublie l'état en mémoire (relu depuis localStorage au prochain accès). */
export function resetStopwatchCache(): void {
  stopwatchCache = undefined;
}

// ───────────── Date et heure locales (fuseau des préférences) ─────────────

/** { date: 'YYYY-MM-DD', time: 'HH:MM' } d'un instant dans le fuseau `tz` (défaut : appareil). */
export function zonedParts(iso: string | Date, tz?: string): { date: string; time: string } {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** Date et heure saisies dans le fuseau `tz` → horodatage ISO (UTC). null si invalide. */
export function zonedToIso(date: string, time: string, tz?: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const h = /^(\d{1,2}):(\d{2})$/.exec(time);
  if (!m || !h) return null;
  const wall = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(h[1]), Number(h[2]));
  if (Number.isNaN(wall)) return null;
  // Décalage du fuseau à cet instant (deux passes pour les changements d'heure).
  let t = wall;
  for (let i = 0; i < 2; i++) {
    const p = zonedParts(new Date(t), tz);
    const seen = Date.parse(`${p.date}T${p.time}:00Z`);
    t += wall - seen;
  }
  return new Date(t).toISOString();
}

/** Durée en secondes → { h, min, s }. */
export function splitDuration(total: number): { h: number; min: number; s: number } {
  const v = Math.max(0, Math.round(total));
  return { h: Math.floor(v / 3600), min: Math.floor((v % 3600) / 60), s: v % 60 };
}
