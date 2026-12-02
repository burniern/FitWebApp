import { Link } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import { usePublicConfig, useResendVerification } from '../../api/public';
import { useToast } from '../Toast';
import { IconMail } from '../icons';

const TEXTS = {
  text: 'Vérifiez votre adresse e-mail pour profiter de l’assistant IA.',
  details: 'Détails',
  resend: 'Renvoyer',
  resent: 'E-mail de vérification renvoyé.',
} as const;

/** Bandeau discret tant que l'adresse e-mail n'est pas vérifiée (l'app reste utilisable). */
export function VerifyBanner() {
  const me = useMe();
  const resend = useResendVerification();
  const toast = useToast();
  const config = usePublicConfig();
  if (!me.data?.needs_email_verification || config.data?.emails_enabled !== true) return null;
  return (
    <div
      className="mt-2 flex items-center gap-2 rounded-xl border border-border/60 bg-surface px-3 py-1 text-sm"
      role="status"
      data-testid="verify-banner"
    >
      <IconMail size={18} className="shrink-0 text-accent" />
      <Link to="/inscription/e-mail" className="min-h-[44px] flex-1 py-2.5 text-muted">
        {TEXTS.text}
      </Link>
      <button
        type="button"
        disabled={resend.isPending}
        onClick={() =>
          resend.mutate(undefined, {
            onSuccess: () => toast.show(TEXTS.resent, { variant: 'success' }),
            onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
          })
        }
        className="min-h-[48px] shrink-0 px-2 font-semibold text-accent disabled:opacity-50"
        data-testid="verify-resend"
      >
        {TEXTS.resend}
      </button>
    </div>
  );
}
