/**
 * Reconnaissance vocale du navigateur (Web Speech API), facultative. Safari (iOS ≥ 14.5) et Chrome l'exposent sous
 * `webkitSpeechRecognition` ; l'audio est alors traité par Apple ou Google, pas par FitWebApp. Ailleurs : absente,
 * le clavier reste toujours disponible. Le texte reconnu est analysé SANS IA (`shared/voice.ts`).
 */

interface RecognitionAlternative {
  transcript: string;
}
interface RecognitionEvent {
  results: ArrayLike<ArrayLike<RecognitionAlternative> & { isFinal?: boolean }>;
}
export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: RecognitionEvent) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const speechSupported = (): boolean => ctor() !== null;

/**
 * Écoute une phrase et renvoie le texte reconnu (le meilleur résultat), ou une erreur ('not-allowed',
 * 'no-speech', 'unsupported'…). `stop()` met fin à l'écoute.
 */
export function listenOnce(lang: string, handlers: { onText: (text: string) => void; onError: (code: string) => void; onEnd: () => void }): {
  stop: () => void;
} {
  const C = ctor();
  if (!C) {
    handlers.onError('unsupported');
    handlers.onEnd();
    return { stop: () => undefined };
  }
  const r = new C();
  r.lang = lang;
  r.interimResults = false;
  r.continuous = false;
  r.maxAlternatives = 1;
  r.onresult = (e) => {
    const text = Array.from(e.results)
      .map((res) => res[0]?.transcript ?? '')
      .join(' ')
      .trim();
    if (text) handlers.onText(text);
  };
  r.onerror = (e) => handlers.onError(e.error ?? 'unknown');
  r.onend = handlers.onEnd;
  try {
    r.start();
  } catch {
    handlers.onError('unknown');
    handlers.onEnd();
  }
  return { stop: () => r.stop() };
}
