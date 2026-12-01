/**
 * Sons synthétisés (Web Audio). Safari iOS n'autorise la lecture qu'après un geste utilisateur :
 * `installAudioUnlock()` crée/reprend le contexte audio au premier toucher, clic ou touche.
 * Pas de `navigator.vibrate` (non supporté sur iOS).
 */

type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function context(): AudioContext | null {
  if (ctx) return ctx;
  const Ctor = audioCtor();
  if (!Ctor) return null;
  try {
    ctx = new Ctor();
  } catch {
    ctx = null;
  }
  return ctx;
}

/** Débloque l'audio (à appeler dans un gestionnaire de geste utilisateur). */
export function unlockAudio(): void {
  const c = context();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  // Un tampon silencieux « amorce » la sortie audio sur iOS.
  try {
    const buffer = c.createBuffer(1, 1, 22050);
    const src = c.createBufferSource();
    src.buffer = buffer;
    src.connect(c.destination);
    src.start(0);
  } catch {
    /* ignoré */
  }
}

let unlockInstalled = false;

/** Installe un déblocage audio au premier geste utilisateur (idempotent). */
export function installAudioUnlock(): void {
  if (unlockInstalled || typeof document === 'undefined') return;
  unlockInstalled = true;
  const events = ['pointerdown', 'touchend', 'keydown'] as const;
  const handler = () => {
    unlockAudio();
    if (ctx && ctx.state === 'running') events.forEach((e) => document.removeEventListener(e, handler, true));
  };
  events.forEach((e) => document.addEventListener(e, handler, true));
}

/** Bip de fin de repos : trois tonalités courtes (la dernière plus aiguë). Silencieux si l'audio est indisponible. */
export function playBeep(): void {
  const c = context();
  if (!c) return;
  if (c.state === 'suspended') void c.resume().catch(() => undefined);
  const tones: Array<[number, number]> = [
    [0, 880],
    [0.25, 880],
    [0.5, 1320],
  ];
  try {
    for (const [offset, freq] of tones) {
      const t = c.currentTime + offset;
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.5, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    }
  } catch {
    /* ignoré */
  }
}
