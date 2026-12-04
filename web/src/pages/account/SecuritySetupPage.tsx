import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage } from '../../api/client';
import { queryKeys, useMe } from '../../api/hooks';
import { useLogout } from '../../api/account';
import { Button, ChoiceCard, PageSpinner, useToast } from '../../components';
import { RecoveryCodesPanel } from '../../components/account/RecoveryCodesPanel';
import { fetchFreshRecoveryCodes, PasskeySetupFlow, TotpSetupFlow } from '../../components/account/TwoFactorFlows';
import { passkeysSupported } from '../../lib/passkey';
import { isAdminRole } from '../../lib/audit';

export type SetupMethod = 'passkey' | 'totp';
type Step = 'choose' | SetupMethod | 'codes';

/**
 * `/securite/configurer` : assistant 2FA obligatoire (session restreinte après invitation ou réinitialisation).
 * Passkey (recommandé) ou application d'authentification, puis codes de secours affichés une seule fois.
 */
export function SecuritySetupPage() {
  const { t } = useTranslation(['auth', 'common']);
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const logout = useLogout();
  const location = useLocation();
  const navState = location.state as { method?: SetupMethod; next?: string } | null;
  const requested = navState?.method;
  // Après une inscription par passkey : on enchaîne sur l'écran « Vérifiez votre e-mail ».
  const next = navState?.next && navState.next.startsWith('/') && !navState.next.startsWith('//') ? navState.next : '/';
  const user = me.data?.user;
  const canTotp = user ? user.has_password : true;
  const canPasskey = passkeysSupported();

  const initial: Step =
    requested === 'passkey' && canPasskey ? 'passkey' : requested === 'totp' && canTotp ? 'totp' : 'choose';
  const [step, setStep] = useState<Step>(initial);
  const [choice, setChoice] = useState<SetupMethod>(canPasskey ? 'passkey' : 'totp');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesError, setCodesError] = useState<string | null>(null);

  if (me.isPending) return <PageSpinner />;

  const finish = async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.me });
    navigate(next, { replace: true });
  };

  const onEnabled = async (received: string[] | null) => {
    if (received) {
      setCodes(received);
      setStep('codes');
      return;
    }
    // Pas de codes dans la réponse : on en génère si le compte n'en a aucun.
    if (user && user.recovery_codes_left > 0) {
      toast.show(t('setup.enabled'), { variant: 'success' });
      await finish();
      return;
    }
    setStep('codes');
    try {
      const fresh = await fetchFreshRecoveryCodes();
      if (fresh) setCodes(fresh);
      else await finish();
    } catch (e) {
      setCodesError(errorMessage(e));
    }
  };

  const title =
    step === 'codes' ? t('setup.titleCodes') : step === 'totp' ? t('setup.titleTotp') : step === 'passkey' ? t('setup.titlePasskey') : t('setup.title');

  return (
    <main className="mx-auto flex min-h-[100dvh] max-w-md flex-col gap-5 px-5 pb-safe pt-safe">
      <header className="pt-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-accent">
          {step === 'codes' ? t('setup.lastStep') : isAdminRole(user?.role) ? t('setup.mandatory') : t('setup.accountSecurity')}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{title}</h1>
        {step === 'choose' && (
          <p className="mt-2 text-muted">{t('setup.intro')}</p>
        )}
      </header>

      {step === 'choose' && (
        <div className="flex flex-col gap-3" role="radiogroup" aria-label={t('setup.methodLabel')}>
          <ChoiceCard
            selected={choice === 'passkey'}
            onSelect={() => setChoice('passkey')}
            title={t('credentials.passkeyTitle')}
            description={canPasskey ? t('explain.passkey') : t('setup.passkeyUnavailable')}
            testId="setup-choose-passkey"
            className={canPasskey ? undefined : 'opacity-50'}
          />
          {canTotp && (
            <ChoiceCard
              selected={choice === 'totp'}
              onSelect={() => setChoice('totp')}
              title={t('setup.titleTotp')}
              description={t('explain.totp')}
              testId="setup-choose-totp"
            />
          )}
          <Button
            size="lg"
            block
            className="mt-2"
            disabled={choice === 'passkey' && !canPasskey}
            onClick={() => setStep(choice)}
            data-testid="setup-continue"
          >
            {t('common:actions.continue')}
          </Button>
        </div>
      )}

      {step === 'passkey' && (
        <>
          <PasskeySetupFlow onDone={(c) => void onEnabled(c)} />
          {canTotp && (
            <Button variant="ghost" block onClick={() => setStep('choose')}>
              {t('setup.otherMethod')}
            </Button>
          )}
        </>
      )}

      {step === 'totp' && (
        <>
          <TotpSetupFlow onDone={(c) => void onEnabled(c)} />
          <Button variant="ghost" block onClick={() => setStep('choose')}>
            {t('setup.otherMethod')}
          </Button>
        </>
      )}

      {step === 'codes' &&
        (codes ? (
          <RecoveryCodesPanel codes={codes} username={user?.username ?? null} onContinue={() => void finish()} continueLabel={t('setup.goToApp')} />
        ) : codesError ? (
          <div className="flex flex-col gap-3">
            <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
              {codesError}
            </p>
            <Button variant="secondary" block onClick={() => void onEnabled(null)}>
              {t('common:actions.retry')}
            </Button>
          </div>
        ) : (
          <PageSpinner />
        ))}

      {step !== 'codes' && (
        <div className="mt-auto pb-6">
          <Button
            variant="ghost"
            block
            loading={logout.isPending}
            onClick={() => logout.mutate(undefined, { onSuccess: () => navigate('/connexion', { replace: true }) })}
            data-testid="logout"
          >
            {t('setup.logout')}
          </Button>
        </div>
      )}
    </main>
  );
}
