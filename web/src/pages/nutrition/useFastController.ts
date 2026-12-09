import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { FastPreset } from '@shared/types';
import { endFastRequest, nutritionPlusKeys, startFastRequest, useFasting } from '../../api/nutritionPlus';
import { isApiError } from '../../api/client';
import { loadLocalFast, localFromServer, newClientId, saveLocalFast, syncLocalFast, type LocalFast } from '../../lib/fasting';

/** Instant courant rafraîchi toutes les `ms` (minuteur). */
export function useNow(ms = 1000, active = true): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms, active]);
  return now;
}

/**
 * Jeûne en cours : état local (stockage, hors ligne, survit au rechargement) réconcilié avec le serveur.
 * Démarrer et terminer agissent d'abord localement, puis sont envoyés (nouvel essai au retour du réseau).
 */
export function useFastController(enabled: boolean) {
  const qc = useQueryClient();
  const server = useFasting(enabled);
  const [local, setLocal] = useState<LocalFast | null>(() => loadLocalFast());
  const syncing = useRef(false);

  const persist = useCallback((f: LocalFast | null) => {
    saveLocalFast(f);
    setLocal(f);
  }, []);

  const sync = useCallback(async () => {
    const l = loadLocalFast();
    if (!l || syncing.current) return;
    syncing.current = true;
    try {
      persist(await syncLocalFast(l, { start: startFastRequest, end: (id, ended_at) => endFastRequest(id, { ended_at }) }));
      void qc.invalidateQueries({ queryKey: nutritionPlusKeys.fasts });
    } catch (e) {
      // Un autre jeûne est déjà en cours sur le serveur (autre appareil) : celui du serveur fait foi.
      if (isApiError(e) && e.status === 409) {
        persist(null);
        void qc.invalidateQueries({ queryKey: nutritionPlusKeys.fasts });
      }
      // Hors ligne : nouvel essai au retour du réseau.
    } finally {
      syncing.current = false;
    }
  }, [persist, qc]);

  useEffect(() => {
    if (!enabled) return;
    void sync();
    const onOnline = () => void sync();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [enabled, sync]);

  // Réconciliation avec le serveur (autre appareil, modification a posteriori).
  const data = server.data;
  useEffect(() => {
    if (!data) return;
    const l = loadLocalFast();
    if (data.active) {
      if (!l || (l.id === data.active.id && !l.ended_at)) persist(localFromServer(data.active));
    } else if (l && l.id !== null && !l.ended_at) {
      persist(null); // terminé ou supprimé ailleurs
    }
  }, [data, persist]);

  const current = local && !local.ended_at ? local : null;

  const start = (preset: FastPreset, target_minutes: number, notify: boolean, startedAt?: string) => {
    persist({
      client_id: newClientId(),
      id: null,
      started_at: startedAt ?? new Date().toISOString(),
      target_minutes,
      preset,
      notify,
      ended_at: null,
    });
    void sync();
  };

  const end = () => {
    if (!current) return;
    persist({ ...current, ended_at: new Date().toISOString() });
    void sync();
  };

  /** Mise à jour locale du jeûne en cours (après une modification acceptée par le serveur). */
  const patchLocal = (patch: Partial<LocalFast>) => {
    if (current) persist({ ...current, ...patch });
  };

  return { server, current, start, end, patchLocal, pending: local !== null && (local.id === null || local.ended_at !== null) };
}
