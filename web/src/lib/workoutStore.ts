/**
 * Séance en cours : état complet dans IndexedDB (idb-keyval, clé `active-workout`) à chaque modification,
 * synchronisation `PUT /api/workouts/:id` (débounce 1 s) avec file de rejeu persistante (dernier état gagnant),
 * relancée sur `online`, au démarrage et au retour au premier plan. La finalisation et l'abandon hors ligne
 * sont mis en file (`finish` / `delete`) et rejoués au retour du réseau.
 */
import { useSyncExternalStore } from 'react';
import { del as idbDel, get as idbGet, set as idbSet } from 'idb-keyval';
import type { CoachSuggestion, ExerciseSummary, FinishWorkoutResponse, GymEquipment, Workout, WorkoutUpsert } from '@shared/types';
import { api, errorMessage, isApiError } from '../api/client';
import { normalizeSets, tidyWorkout, toUpsert, type LastMap, type PlanEntry } from './workoutLogic';

// ───────────── Stockage clé-valeur ─────────────

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

export function memoryKV(): KV {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => (m.has(k) ? (structuredClone(m.get(k)) as T) : undefined),
    set: async (k, v) => void m.set(k, structuredClone(v)),
    del: async (k) => void m.delete(k),
  };
}

/** IndexedDB via idb-keyval ; repli mémoire si IndexedDB est indisponible (navigation privée, tests). */
export function defaultKV(): KV {
  if (typeof indexedDB === 'undefined') return memoryKV();
  const fallback = memoryKV();
  let broken = false;
  const guard = async <T>(fn: () => Promise<T>, alt: () => Promise<T>): Promise<T> => {
    if (broken) return alt();
    try {
      return await fn();
    } catch {
      broken = true;
      return alt();
    }
  };
  return {
    get: <T>(k: string) => guard(() => idbGet<T>(k), () => fallback.get<T>(k)),
    set: (k, v) => guard(() => idbSet(k, v), () => fallback.set(k, v)),
    del: (k) => guard(() => idbDel(k), () => fallback.del(k)),
  };
}

export const ACTIVE_KEY = 'active-workout';
export const QUEUE_KEY = 'workout-sync-queue';
export const SUMMARY_KEY = 'workout-summary';

// ───────────── Types ─────────────

/** Phase 18 : `measure` (répétitions ou durée) et `loadable` (false : exercice doux, sans charge). */
export type ExerciseInfo = Pick<ExerciseSummary, 'id' | 'name' | 'images' | 'primary_muscles' | 'equipment' | 'measure' | 'loadable'>;

export interface ActiveSession {
  /** `updated_at` = horodatage de la dernière modification locale. */
  workout: Workout;
  /** Nom / images des exercices (les séries ne portent que l'identifiant). */
  exercises: Record<string, ExerciseInfo>;
  /** Dernière performance par exercice (« précédent »). */
  last: LastMap;
  /** Consignes du modèle / programme par exercice. */
  plan: Record<string, PlanEntry>;
  /** Phase 11 : suggestion du coach par exercice (badge, explication, stagnation). */
  coach?: Record<string, CoachSuggestion>;
  /** Phase 11 : équipements du lieu de la séance (copie pour le calcul hors ligne des charges disponibles). */
  gear?: GymEquipment[];
  /** `updated_at` local de la dernière version acceptée par le serveur (null : jamais synchronisée). */
  synced_at: string | null;
}

export type QueueItem =
  | { kind: 'upsert'; id: string; version: string; workout: WorkoutUpsert }
  | { kind: 'finish'; id: string; workout: WorkoutUpsert }
  | { kind: 'delete'; id: string };

export interface CompletedSummary {
  workout: Workout;
  exercises: Record<string, ExerciseInfo>;
  plan: Record<string, PlanEntry>;
  /** Phase 11 : suggestions utilisées, matériel et dernières performances (prochaines cibles du récapitulatif). */
  coach?: Record<string, CoachSuggestion>;
  gear?: GymEquipment[];
  last?: LastMap;
  /** Réponse du serveur (records battus…), null tant que la finalisation n'est pas rejouée. */
  response: FinishWorkoutResponse | null;
  pending: boolean;
  /** Échec définitif de la finalisation (erreur non rejouable : 400, 409…) — affiché avec « Réessayer ». */
  error?: string | null;
}

export type SyncStatus = 'synced' | 'pending' | 'offline' | 'error';

export interface WorkoutStoreSnapshot {
  loaded: boolean;
  active: ActiveSession | null;
  summary: CompletedSummary | null;
  queueLength: number;
  status: SyncStatus;
  lastError: string | null;
}

export interface WorkoutStoreOptions {
  storage?: KV;
  now?: () => Date;
  debounceMs?: number;
  isOnline?: () => boolean;
}

export const isDirty = (s: ActiveSession): boolean => s.synced_at !== s.workout.updated_at;

/** Erreur « transitoire » : on garde l'action en file pour la rejouer plus tard. */
function isRetryable(e: unknown): boolean {
  if (!isApiError(e)) return true;
  return e.code === 'NETWORK' || e.status === 0 || e.status === 401 || e.status === 408 || e.status === 429 || e.status >= 500;
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) || 0 : 0);

export class WorkoutStore {
  private storage: KV;
  private readonly now: () => Date;
  private readonly debounceMs: number;
  private readonly isOnline: () => boolean;

  private loaded = false;
  private active: ActiveSession | null = null;
  private summary: CompletedSummary | null = null;
  private queue: QueueItem[] = [];
  private lastError: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private processing: Promise<void> | null = null;
  private rerun = false;
  private writes: Promise<unknown> = Promise.resolve();
  private initPromise: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private snapshot: WorkoutStoreSnapshot;
  private detach: (() => void) | null = null;
  /** Requêtes `keepalive` (envoi pendant la fermeture de la page). */
  private keepalive = false;

  constructor(opts: WorkoutStoreOptions = {}) {
    this.storage = opts.storage ?? defaultKV();
    this.now = opts.now ?? (() => new Date());
    this.debounceMs = opts.debounceMs ?? 1000;
    this.isOnline = opts.isOnline ?? (() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
    this.snapshot = this.buildSnapshot();
  }

  // ───── Abonnement React ─────

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  getSnapshot = (): WorkoutStoreSnapshot => this.snapshot;

  private buildSnapshot(): WorkoutStoreSnapshot {
    const pending = this.debounceTimer !== null || this.queue.length > 0 || (this.active !== null && isDirty(this.active));
    const status: SyncStatus = !this.isOnline()
      ? 'offline'
      : pending
        ? 'pending'
        : this.lastError
          ? 'error'
          : 'synced';
    return {
      loaded: this.loaded,
      active: this.active,
      summary: this.summary,
      queueLength: this.queue.length,
      status,
      lastError: this.lastError,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    this.listeners.forEach((l) => l());
  }

  // ───── Persistance ─────

  private write(key: string, value: unknown | undefined): Promise<void> {
    const op = () => (value === undefined ? this.storage.del(key) : this.storage.set(key, value));
    const p = this.writes.then(op, op);
    this.writes = p.catch(() => undefined);
    return p.catch(() => undefined);
  }

  private persistActive() {
    return this.write(ACTIVE_KEY, this.active ?? undefined);
  }
  private persistQueue() {
    return this.write(QUEUE_KEY, this.queue.length ? this.queue : undefined);
  }
  private persistSummary() {
    return this.write(SUMMARY_KEY, this.summary ?? undefined);
  }

  /** Attend la fin des écritures en cours (tests, avant navigation). */
  async settled(): Promise<void> {
    await this.writes;
    if (this.processing) await this.processing;
  }

  // ───── Cycle de vie ─────

  /** Restaure l'état local, branche les écouteurs (online, visibilitychange), réconcilie avec le serveur. */
  init(): Promise<void> {
    if (!this.initPromise) this.initPromise = this.doInit();
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    const [active, queue, summary] = await Promise.all([
      this.storage.get<ActiveSession>(ACTIVE_KEY).catch(() => undefined),
      this.storage.get<QueueItem[]>(QUEUE_KEY).catch(() => undefined),
      this.storage.get<CompletedSummary>(SUMMARY_KEY).catch(() => undefined),
    ]);
    // Une modification faite pendant le chargement a priorité.
    if (!this.active && active) this.active = active;
    if (queue?.length) this.queue = [...queue, ...this.queue];
    if (!this.summary && summary) this.summary = summary;
    this.loaded = true;
    this.attachListeners();
    this.emit();
    await this.reconcile();
    if (this.active && isDirty(this.active)) this.enqueueUpsert();
    await this.processQueue();
  }

  private attachListeners(): void {
    if (this.detach || typeof window === 'undefined') return;
    const onOnline = () => {
      this.emit();
      void this.processQueue();
    };
    const onOffline = () => this.emit();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void this.flush();
      else this.flushOnHide(); // passage en arrière-plan : on écrit et on pousse tout de suite
    };
    const onPageHide = () => this.flushOnHide();
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisible);
    this.detach = () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }

  /**
   * Page masquée ou fermée (`visibilitychange` hidden, `pagehide`) : iOS peut tuer l'app à tout moment.
   * Réécrit immédiatement l'état complet (séance, file, récapitulatif) et pousse la synchro sans attendre le débounce.
   */
  flushOnHide(): void {
    const hadDebounce = this.debounceTimer !== null;
    this.cancelDebounce();
    this.enqueueUpsert();
    void this.persistActive();
    void this.persistQueue();
    void this.persistSummary();
    if (hadDebounce || this.queue.length) {
      this.keepalive = true;
      void this.processQueue().finally(() => {
        this.keepalive = false;
      });
    }
  }

  /** Compare la séance locale avec `GET /api/workouts/active` (la plus récente gagne, l'état local non synchronisé est prioritaire). */
  private async reconcile(): Promise<void> {
    let server: Workout | null;
    try {
      server = await api<Workout | null>('GET', '/api/workouts/active');
    } catch {
      return; // hors ligne : l'état local fait foi
    }
    const closed = new Set(this.queue.filter((q) => q.kind !== 'upsert').map((q) => q.id));
    if (server && closed.has(server.id)) server = null;
    const local = this.active;

    if (!local) {
      if (server) this.adopt(server, null);
      return;
    }
    if (server && server.id === local.workout.id) {
      if (!isDirty(local) && time(server.updated_at) > time(local.workout.updated_at)) this.adopt(server, local);
      return;
    }
    if (server && server.id !== local.workout.id) {
      if (!isDirty(local) && time(server.updated_at) > time(local.workout.updated_at)) this.adopt(server, null);
      return;
    }
    // Pas de séance active côté serveur.
    if (isDirty(local)) return;
    try {
      const remote = await api<Workout>('GET', `/api/workouts/${local.workout.id}`);
      if (remote.status === 'done') this.clearActive();
    } catch (e) {
      if (isApiError(e) && e.status === 404) this.clearActive();
    }
  }

  private adopt(server: Workout, keep: ActiveSession | null): void {
    this.active = {
      workout: { ...server, sets: normalizeSets(server.sets) },
      exercises: keep?.exercises ?? {},
      last: keep?.last ?? {},
      plan: keep?.plan ?? {},
      ...(keep?.coach ? { coach: keep.coach } : {}),
      ...(keep?.gear ? { gear: keep.gear } : {}),
      synced_at: server.updated_at,
    };
    void this.persistActive();
    this.emit();
  }

  /** Reprend localement une séance active trouvée sur le serveur (aucune séance locale). */
  adoptRemote(server: Workout): void {
    if (this.active) return;
    // Séance terminée / abandonnée localement mais pas encore synchronisée : ne pas la ressusciter.
    if (this.queue.some((q) => q.kind !== 'upsert' && q.id === server.id)) return;
    this.adopt(server, null);
  }

  private clearActive(): void {
    this.active = null;
    void this.persistActive();
    this.emit();
  }

  // ───── Mutations ─────

  /** Démarre une nouvelle séance (remplace l'éventuelle séance locale). */
  begin(session: Omit<ActiveSession, 'synced_at'> & { synced_at?: string | null }): void {
    const nowIso = this.now().toISOString();
    this.active = {
      ...session,
      workout: { ...session.workout, sets: normalizeSets(session.workout.sets), updated_at: nowIso },
      synced_at: session.synced_at ?? null,
    };
    void this.persistActive();
    this.scheduleSync();
    this.emit();
  }

  /** Modifie la séance active (sauvegarde immédiate en local, synchro débouncée). */
  update(mut: (s: ActiveSession) => ActiveSession): void {
    if (!this.active) return;
    const next = mut(this.active);
    if (next === this.active) return;
    // Phase 20 : groupes (supersets, circuits) réparés après chaque modification (déplacement, suppression…).
    const tidy = tidyWorkout(next.workout.sets, next.workout.groups);
    this.active = {
      ...next,
      workout: {
        ...next.workout,
        sets: tidy.sets,
        ...(tidy.groups.length || next.workout.groups ? { groups: tidy.groups } : {}),
        updated_at: this.now().toISOString(),
      },
    };
    void this.persistActive();
    this.scheduleSync();
    this.emit();
  }

  /** Données annexes (noms d'exercices, dernière fois…) sans déclencher de synchro. */
  patchMeta(mut: (s: ActiveSession) => ActiveSession): void {
    if (!this.active) return;
    this.active = { ...mut(this.active), workout: this.active.workout, synced_at: this.active.synced_at };
    void this.persistActive();
    this.emit();
  }

  private scheduleSync(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      this.enqueueUpsert();
      void this.processQueue();
    }, this.debounceMs);
  }

  private cancelDebounce(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
  }

  private enqueue(item: QueueItem): void {
    // Dernier état gagnant : une seule action en attente par séance pour l'upsert ; finish / delete remplacent tout.
    this.queue = this.queue.filter((q) => {
      if (q.id !== item.id) return true;
      if (item.kind === 'upsert') return q.kind !== 'upsert';
      return false;
    });
    this.queue.push(item);
    void this.persistQueue();
  }

  private enqueueUpsert(): void {
    if (!this.active || !isDirty(this.active)) return;
    const w = this.active.workout;
    this.enqueue({ kind: 'upsert', id: w.id, version: w.updated_at, workout: toUpsert(w) });
    this.emit();
  }

  /** Synchro forcée : pousse immédiatement l'état courant. Retourne true si tout est synchronisé. */
  async flush(): Promise<boolean> {
    this.cancelDebounce();
    this.enqueueUpsert();
    await this.processQueue();
    return this.queue.length === 0;
  }

  /** Rejoue la file dans l'ordre ; s'arrête à la première erreur transitoire. */
  processQueue(): Promise<void> {
    if (this.processing) {
      this.rerun = true;
      return this.processing;
    }
    this.processing = (async () => {
      do {
        this.rerun = false;
        await this.drain();
      } while (this.rerun);
    })().finally(() => {
      this.processing = null;
      this.emit();
    });
    return this.processing;
  }

  private async drain(): Promise<void> {
    while (this.queue.length) {
      const item = this.queue[0]!;
      try {
        await this.run(item);
        this.lastError = null;
      } catch (e) {
        if (isRetryable(e)) {
          this.emit();
          return;
        }
        this.lastError = errorMessage(e);
        // Finalisation refusée définitivement : on la garde visible (récapitulatif) au lieu de la perdre.
        if (item.kind === 'finish' && this.summary && this.summary.workout.id === item.id) {
          this.summary = { ...this.summary, pending: false, error: this.lastError };
          void this.persistSummary();
        }
      }
      // Retire l'élément traité (s'il n'a pas été remplacé entre-temps).
      if (this.queue[0] === item) this.queue.shift();
      else this.queue = this.queue.filter((q) => q !== item);
      void this.persistQueue();
      this.emit();
    }
  }

  private async run(item: QueueItem): Promise<void> {
    if (item.kind === 'upsert') {
      await api<Workout>('PUT', `/api/workouts/${item.id}`, item.workout, this.keepalive ? { keepalive: true } : undefined);
      if (this.active && this.active.workout.id === item.id && this.active.workout.updated_at === item.version) {
        this.active = { ...this.active, synced_at: item.version };
        void this.persistActive();
      }
      return;
    }
    if (item.kind === 'finish') {
      await api<Workout>('PUT', `/api/workouts/${item.id}`, item.workout);
      const response = await api<FinishWorkoutResponse>('POST', `/api/workouts/${item.id}/finish`);
      if (this.summary && this.summary.workout.id === item.id) {
        this.summary = { ...this.summary, response, pending: false, error: null };
        void this.persistSummary();
      }
      return;
    }
    try {
      await api<void>('DELETE', `/api/workouts/${item.id}`);
    } catch (e) {
      if (!(isApiError(e) && e.status === 404)) throw e;
    }
  }

  /**
   * Termine la séance : marque terminée localement (séries non validées supprimées si `dropUndone`),
   * met la finalisation en file et tente de la rejouer immédiatement.
   */
  async finish({ dropUndone }: { dropUndone: boolean }): Promise<CompletedSummary> {
    const s = this.active;
    if (!s) throw new Error('Aucune séance en cours.');
    this.cancelDebounce();
    const endedAt = this.now().toISOString();
    const tidy = tidyWorkout(dropUndone ? s.workout.sets.filter((x) => x.done) : s.workout.sets, s.workout.groups);
    const sets = tidy.sets;
    const workout: Workout = {
      ...s.workout,
      sets,
      ...(s.workout.groups ? { groups: tidy.groups } : {}),
      status: 'done',
      ended_at: endedAt,
      updated_at: endedAt,
    };
    this.summary = {
      workout,
      exercises: s.exercises,
      plan: s.plan,
      ...(s.coach ? { coach: s.coach } : {}),
      ...(s.gear ? { gear: s.gear } : {}),
      last: s.last,
      response: null,
      pending: true,
    };
    this.active = null;
    void this.persistSummary();
    void this.persistActive();
    this.enqueue({ kind: 'finish', id: workout.id, workout: toUpsert(workout) });
    this.emit();
    await this.processQueue();
    return this.summary;
  }

  /** Relance la finalisation du récapitulatif après un échec définitif (bouton « Réessayer »). */
  async retryFinish(): Promise<CompletedSummary | null> {
    const s = this.summary;
    if (!s || !s.error) return s;
    this.summary = { ...s, pending: true, error: null };
    void this.persistSummary();
    this.enqueue({ kind: 'finish', id: s.workout.id, workout: toUpsert(s.workout) });
    this.emit();
    await this.processQueue();
    return this.summary;
  }

  /** Abandonne la séance (suppression locale + DELETE, rejoué si hors ligne). */
  async discard(): Promise<void> {
    const s = this.active;
    if (!s) return;
    this.cancelDebounce();
    this.active = null;
    void this.persistActive();
    this.enqueue({ kind: 'delete', id: s.workout.id });
    this.emit();
    await this.processQueue();
  }

  /**
   * Déconnexion / changement d'utilisateur : efface la séance en cours, le récapitulatif et la file de synchro
   * (mémoire + IndexedDB) pour qu'aucune donnée d'un compte ne soit visible ni rejouée par le suivant.
   */
  async wipe(): Promise<void> {
    this.cancelDebounce();
    if (this.initPromise) await this.initPromise.catch(() => undefined);
    if (this.processing) await this.processing.catch(() => undefined);
    this.active = null;
    this.summary = null;
    this.queue = [];
    this.lastError = null;
    await this.writes;
    await Promise.all([ACTIVE_KEY, QUEUE_KEY, SUMMARY_KEY].map((k) => this.storage.del(k).catch(() => undefined)));
    this.emit();
  }

  /** Remet le store à zéro (tests). */
  async reset(storage?: KV): Promise<void> {
    this.cancelDebounce();
    this.detach?.();
    this.detach = null;
    if (this.processing) await this.processing.catch(() => undefined);
    this.storage = storage ?? memoryKV();
    this.loaded = false;
    this.active = null;
    this.summary = null;
    this.queue = [];
    this.lastError = null;
    this.initPromise = null;
    this.writes = Promise.resolve();
    this.emit();
  }
}

/** Instance partagée de l'application. */
export const workoutStore = new WorkoutStore();

export function useWorkoutStore(): WorkoutStoreSnapshot {
  return useSyncExternalStore(workoutStore.subscribe, workoutStore.getSnapshot, workoutStore.getSnapshot);
}
