import type { MeResponse } from '@shared/types';
import { isApiError } from '../api/client';
import { useMe } from '../api/hooks';
import { cn } from '../lib/cn';

const nf = new Intl.NumberFormat('fr-CH');

/** Quota IA quotidien de l'utilisateur (`me.ai`), null si inconnu. */
export function aiQuota(me: MeResponse | null | undefined): { used: number; limit: number; left: number } | null {
  const ai = me?.ai;
  if (!ai || !ai.enabled || !Number.isFinite(ai.daily_limit)) return null;
  return { used: ai.used_today, limit: ai.daily_limit, left: Math.max(0, ai.daily_limit - ai.used_today) };
}

/**
 * Message dédié au 429 `AI_QUOTA` dû au quota quotidien de l'utilisateur (compteur `me.ai` au plafond, la
 * valeur en cache pouvant être en retard d'un appel). Null sinon : l'écran garde son message « crédit
 * Anthropic épuisé / limite de l'API ».
 */
export function aiQuotaMessage(e: unknown, me: MeResponse | null | undefined): string | null {
  if (!isApiError(e) || e.code !== 'AI_QUOTA' || e.status !== 429) return null;
  const q = aiQuota(me);
  if (!q || q.used + 1 < q.limit) return null;
  return `Vous avez atteint votre limite quotidienne d’utilisation de l’IA (${nf.format(q.limit)} par jour). Elle se renouvelle demain ; en attendant, utilisez la saisie manuelle.`;
}

/** « IA aujourd'hui : 3 / 40 » — rappel discret du quota sur les écrans qui consomment l'IA. */
export function AiQuotaNote({ className }: { className?: string }) {
  const me = useMe();
  const q = aiQuota(me.data);
  if (!q) return null;
  const low = q.left <= Math.max(1, Math.floor(q.limit * 0.1));
  return (
    <p className={cn('text-center text-sm', low ? 'text-carbs' : 'text-muted', className)} data-testid="ai-quota">
      IA aujourd’hui :{' '}
      <span className="font-semibold tabular-nums">
        {nf.format(q.used)} / {nf.format(q.limit)}
      </span>
      {q.left === 0 ? ' — limite atteinte' : ''}
    </p>
  );
}
