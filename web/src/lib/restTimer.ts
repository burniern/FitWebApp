/**
 * Minuteur de repos fondé sur un horodatage de fin persistant (localStorage) → survit au rechargement.
 * La notification push côté serveur est programmée au démarrage (POST /api/push/rest-timer)
 * et annulée au passage / à la fin au premier plan (DELETE). Les erreurs push sont ignorées
 * (push non configuré, hors ligne…).
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { RestTimerRequest } from '@shared/types';
import { api } from '../api/client';

export const REST_TIMER_KEY = 'fw-rest-timer';
export const DEFAULT_REST_S = 90;
export const MIN_PUSH_S = 10;
export const MAX_REST_S = 900;

export interface RestTimerState {
  /** Horodatage (ms) de fin. */
  endsAt: number;
  /** Durée totale programmée (s), ajustements compris. */
  duration: number;
  exerciseName?: string;
}

export interface PushApi {
  schedule: (req: RestTimerRequest) => Promise<unknown>;
  cancel: () => Promise<unknown>;
}

const defaultPush: PushApi = {
  schedule: (req) => api('POST', '/api/push/rest-timer', req),
  cancel: () => api('DELETE', '/api/push/rest-timer'),
};

interface KeyValueSync {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function safeLocalStorage(): KeyValueSync | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export interface RestTimerOptions {
  now?: () => number;
  storage?: KeyValueSync | null;
  push?: PushApi;
}

export class RestTimer {
  private state: RestTimerState | null = null;
  private listeners = new Set<() => void>();
  private readonly now: () => number;
  private readonly storage: KeyValueSync | null;
  private readonly push: PushApi;

  constructor(opts: RestTimerOptions = {}) {
    this.now = opts.now ?? (() => Date.now());
    this.storage = opts.storage === undefined ? safeLocalStorage() : opts.storage;
    this.push = opts.push ?? defaultPush;
    this.state = this.load();
  }

  private load(): RestTimerState | null {
    try {
      const raw = this.storage?.getItem(REST_TIMER_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw) as RestTimerState;
      return typeof s.endsAt === 'number' && typeof s.duration === 'number' ? s : null;
    } catch {
      return null;
    }
  }

  private save(): void {
    try {
      if (this.state) this.storage?.setItem(REST_TIMER_KEY, JSON.stringify(this.state));
      else this.storage?.removeItem(REST_TIMER_KEY);
    } catch {
      /* stockage indisponible : le minuteur reste en mémoire */
    }
    this.listeners.forEach((l) => l());
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getState = (): RestTimerState | null => this.state;

  /** Secondes restantes (arrondi supérieur), 0 si terminé ou inactif. */
  remaining(at: number = this.now()): number {
    if (!this.state) return 0;
    return Math.max(0, Math.ceil((this.state.endsAt - at) / 1000));
  }

  private schedulePush(seconds: number): void {
    if (seconds < MIN_PUSH_S) {
      this.cancelPush();
      return;
    }
    const req: RestTimerRequest = { seconds: Math.min(MAX_REST_S, Math.round(seconds)) };
    if (this.state?.exerciseName) req.exercise_name = this.state.exerciseName;
    void this.push.schedule(req).catch(() => undefined);
  }

  private cancelPush(): void {
    void this.push.cancel().catch(() => undefined);
  }

  /** Démarre (ou relance) le minuteur pour `seconds` secondes. */
  start(seconds: number, exerciseName?: string): void {
    const s = Math.max(1, Math.min(MAX_REST_S, Math.round(seconds || DEFAULT_REST_S)));
    this.state = { endsAt: this.now() + s * 1000, duration: s, ...(exerciseName ? { exerciseName } : {}) };
    this.save();
    this.schedulePush(s);
  }

  /** Ajoute (ou retire, si négatif) des secondes. Si le temps restant tombe à 0, le minuteur est arrêté. */
  adjust(deltaSeconds: number): void {
    if (!this.state) return;
    const now = this.now();
    const endsAt = Math.min(now + MAX_REST_S * 1000, this.state.endsAt + deltaSeconds * 1000);
    if (endsAt <= now) {
      this.skip();
      return;
    }
    this.state = { ...this.state, endsAt, duration: Math.max(1, this.state.duration + deltaSeconds) };
    this.save();
    this.schedulePush((endsAt - now) / 1000);
  }

  /** Passe le repos : arrête le minuteur et annule la notification. */
  skip(): void {
    if (!this.state) return;
    this.state = null;
    this.save();
    this.cancelPush();
  }

  /**
   * À appeler régulièrement (premier plan) : si le minuteur est écoulé, l'arrête, annule la notification
   * et retourne l'état terminé (sinon null). `overdueMs` : retard depuis la fin.
   */
  checkCompletion(at: number = this.now()): (RestTimerState & { overdueMs: number }) | null {
    if (!this.state || at < this.state.endsAt) return null;
    const done = { ...this.state, overdueMs: at - this.state.endsAt };
    this.state = null;
    this.save();
    this.cancelPush();
    return done;
  }
}

/** Instance partagée de l'application. */
export const restTimer = new RestTimer();

export function useRestTimerState(timer: RestTimer = restTimer): RestTimerState | null {
  return useSyncExternalStore(timer.subscribe, timer.getState, timer.getState);
}

/** Secondes restantes, rafraîchies 4 fois par seconde tant que le minuteur tourne. */
export function useRestRemaining(timer: RestTimer = restTimer): number {
  const state = useRestTimerState(timer);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!state) return;
    const id = setInterval(() => setTick((t) => t + 1), 250);
    return () => clearInterval(id);
  }, [state]);
  return timer.remaining();
}
