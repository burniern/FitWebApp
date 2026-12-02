import { useEffect, useRef, useState } from 'react';
import { loadTurnstile, TURNSTILE_TEXTS } from '../../lib/turnstile';

interface TurnstileWidgetProps {
  siteKey: string | null;
  action: string;
  /** Jeton reçu (null quand il expire ou est réinitialisé). */
  onToken: (token: string | null) => void;
  /** Changer cette valeur réinitialise le widget (un jeton ne sert qu'une fois). */
  resetKey?: number;
}

/** Widget Turnstile : rien n'est chargé si `siteKey` est null (anti-robots désactivé). */
export function TurnstileWidget({ siteKey, action, onToken, resetKey = 0 }: TurnstileWidgetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const tokenCb = useRef(onToken);
  tokenCb.current = onToken;
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let cancelled = false;
    const el = ref.current;
    loadTurnstile()
      .then((ts) => {
        if (cancelled) return;
        widgetId.current = ts.render(el, {
          sitekey: siteKey,
          action,
          theme: 'dark',
          language: 'fr',
          callback: (t) => tokenCb.current(t),
          'expired-callback': () => tokenCb.current(null),
          'error-callback': () => tokenCb.current(null),
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [siteKey, action]);

  useEffect(() => {
    if (resetKey > 0 && widgetId.current && window.turnstile) {
      tokenCb.current(null);
      window.turnstile.reset(widgetId.current);
    }
  }, [resetKey]);

  if (!siteKey) return null;
  return (
    <div className="flex flex-col items-center gap-2">
      <div ref={ref} aria-label={TURNSTILE_TEXTS.label} className="min-h-[65px]" data-testid="turnstile" />
      {failed && (
        <p role="alert" className="text-center text-sm text-danger">
          {TURNSTILE_TEXTS.failed}
        </p>
      )}
    </div>
  );
}
