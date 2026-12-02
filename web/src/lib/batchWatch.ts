/**
 * Plan de batch cooking en cours de génération, mémorisé (localStorage) pour prévenir l'utilisateur
 * par un message dans l'app s'il a quitté l'écran de suivi (la notification Web Push vient du serveur).
 */
export const BATCH_WATCH_KEY = 'fw-batch-watch';

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function getWatchedPlan(): number | null {
  const raw = storage()?.getItem(BATCH_WATCH_KEY);
  const n = raw ? Number(raw) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function setWatchedPlan(id: number | null): void {
  const s = storage();
  if (!s) return;
  if (id === null) s.removeItem(BATCH_WATCH_KEY);
  else s.setItem(BATCH_WATCH_KEY, String(id));
  window.dispatchEvent(new Event('fw-batch-watch'));
}

export function subscribeWatchedPlan(cb: () => void): () => void {
  window.addEventListener('fw-batch-watch', cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener('fw-batch-watch', cb);
    window.removeEventListener('storage', cb);
  };
}
