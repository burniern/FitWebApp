import i18n, { lazyTexts } from '../../i18n';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import { usePublicConfig, useResendVerification } from '../../api/public';
import { useToast } from '../Toast';
import { IconMail } from '../icons';

const TEXTS = lazyTexts(() => ({
  text: i18n.t('auth:verifyBanner.text'),
  details: i18n.t('auth:verifyBanner.details'),
  resend: i18n.t('auth:verifyBanner.resend'),
  resent: i18n.t('auth:verifyBanner.resent'),
}));

/** Bandeau discret tant que l'adresse e-mail n'est pas vérifiée (l'app reste utilisable). */
export function VerifyBanner() {
  useTranslation();
  const me = useMe();
  const resend = useResendVerification();
  const toast = useToast();
  const config = usePublicConfig();
  if (!me.data?.needs_email_verification || config.data?.emails_enabled !== true) return null;
  return (
    <div
      className="mt-2 flex items-center gap-2 rounded-xl border border-divider bg-surface px-3 py-1 text-sm"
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
        className="min-h-touch shrink-0 px-2 font-semibold text-accent disabled:opacity-50"
        data-testid="verify-resend"
      >
        {TEXTS.resend}
      </button>
    </div>
  );
}
