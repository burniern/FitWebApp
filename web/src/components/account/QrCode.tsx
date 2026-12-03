import i18n from '../../i18n';
import { useMemo } from 'react';
import { create } from 'qrcode';

/** Chemin SVG des modules d'un QR code (calculé localement : aucune image externe, aucun HTML injecté). */
export function qrPath(text: string): { size: number; d: string } {
  const { modules } = create(text, { errorCorrectionLevel: 'M' });
  const size = modules.size;
  let d = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules.get(r, c)) d += `M${c} ${r}h1v1h-1z`;
    }
  }
  return { size, d };
}

interface QrCodeProps {
  value: string;
  /** Description pour les lecteurs d'écran. */
  label: string;
  size?: number;
  testId?: string;
}

/** QR code noir sur blanc (contraste maximal pour l'appareil photo), avec marge de 4 modules. */
export function QrCode({ value, label, size = 208, testId }: QrCodeProps) {
  const qr = useMemo(() => {
    try {
      return qrPath(value);
    } catch {
      return null;
    }
  }, [value]);
  if (!qr) return <p className="text-sm text-danger">{i18n.t('auth:qr.error')}</p>;
  const m = 4;
  const box = qr.size + m * 2;
  return (
    <div className="flex justify-center">
      <svg
        role="img"
        aria-label={label}
        data-testid={testId}
        width={size}
        height={size}
        viewBox={`${-m} ${-m} ${box} ${box}`}
        shapeRendering="crispEdges"
        className="rounded-xl"
      >
        <rect x={-m} y={-m} width={box} height={box} fill="#FFFFFF" />
        <path d={qr.d} fill="#000000" />
      </svg>
    </div>
  );
}
