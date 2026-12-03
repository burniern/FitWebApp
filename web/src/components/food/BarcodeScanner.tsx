import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { Spinner } from '../Spinner';

export type ScannerProblem = 'denied' | 'insecure' | 'no-camera' | 'error';

interface BarcodeScannerProps {
  /** Appelé une seule fois avec le code lu ; la caméra est alors arrêtée. */
  onDetected: (code: string) => void;
  onProblem?: (problem: ScannerProblem) => void;
}

/** Arrête toutes les pistes d'un flux vidéo (libère la caméra et l'indicateur iOS). */
function stopStream(video: HTMLVideoElement | null): void {
  const stream = video?.srcObject;
  if (stream && typeof (stream as MediaStream).getTracks === 'function') {
    (stream as MediaStream).getTracks().forEach((t) => t.stop());
  }
  if (video) video.srcObject = null;
}

export function classifyCameraError(e: unknown): ScannerProblem {
  const name = (e as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'denied';
  if (name === 'SecurityError') return 'insecure';
  if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') return 'no-camera';
  return 'error';
}

/**
 * Lecteur de codes-barres EAN-13/EAN-8/UPC-A/UPC-E via @zxing/browser (pas de BarcodeDetector sur iOS).
 * Caméra arrière, vidéo plein cadre avec viseur ; caméra libérée au démontage.
 */
export function BarcodeScanner({ onDetected, onProblem }: BarcodeScannerProps) {
  const { t } = useTranslation('journal');
  const videoRef = useRef<HTMLVideoElement>(null);
  const [starting, setStarting] = useState(true);
  /** Incrémenté au retour au premier plan pour rouvrir la caméra. */
  const [runId, setRunId] = useState(0);
  const detectedRef = useRef(onDetected);
  const problemRef = useRef(onProblem);
  detectedRef.current = onDetected;
  problemRef.current = onProblem;

  useEffect(() => {
    let cancelled = false;
    let controls: { stop: () => void } | null = null;
    let done = false;
    const video = videoRef.current;

    const stopAll = () => {
      try {
        controls?.stop();
      } catch {
        // déjà arrêté
      }
      stopStream(video);
    };

    async function start() {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        problemRef.current?.('insecure');
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        problemRef.current?.(window.isSecureContext === false ? 'insecure' : 'no-camera');
        return;
      }
      try {
        const { BrowserMultiFormatReader, BarcodeFormat } = await import('@zxing/browser');
        const { DecodeHintType } = await import('@zxing/library');
        if (cancelled || !video) return;
        const hints = new Map<number, unknown>([
          [
            DecodeHintType.POSSIBLE_FORMATS,
            [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E],
          ],
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150 });
        const c = await reader.decodeFromConstraints(
          { audio: false, video: { facingMode: { ideal: 'environment' } } },
          video,
          (result) => {
            if (!result || done || cancelled) return;
            done = true;
            stopAll();
            detectedRef.current(result.getText());
          },
        );
        controls = c;
        if (cancelled || done) stopAll();
        else setStarting(false);
      } catch (e) {
        stopAll();
        if (!cancelled) problemRef.current?.(classifyCameraError(e));
      }
    }

    setStarting(true);
    void start();
    const onVisibility = () => {
      // iOS : libérer la caméra en arrière-plan, la rouvrir au retour.
      if (document.visibilityState === 'hidden') {
        cancelled = true;
        stopAll();
      } else if (cancelled && !done) {
        setRunId((n) => n + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      stopAll();
    };
  }, [runId]);

  return (
    <div className="relative aspect-[3/4] w-full overflow-hidden rounded-2xl bg-black">
      <video ref={videoRef} className="h-full w-full object-cover" muted playsInline autoPlay aria-label={t('food.cameraPreview')} />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <div className="h-[28%] w-[78%] rounded-xl border-2 border-accent-fill shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
      </div>
      {starting && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-muted">
          <Spinner />
          {t('food.cameraOpening')}
        </div>
      )}
      <p className="absolute inset-x-0 bottom-3 text-center text-sm text-white/90">{t('food.scanHint')}</p>
    </div>
  );
}
