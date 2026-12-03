import { useTranslation } from 'react-i18next';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse, PasskeyOptionsResponse, ReauthPasswordRequest } from '@shared/types';
import { api, errorMessage, isApiError, requestReauth, setReauthHandler } from '../../api/client';
import { queryKeys, useMe } from '../../api/hooks';
import { isCompleteRecoveryCode, normalizeOtp, normalizeRecoveryCode } from '../../lib/accountRules';
import { isPasskeyCancel, passkeyErrorMessage, passkeysSupported, reauthWithPasskey } from '../../lib/passkey';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { Input } from '../Input';
import { OtpInput } from './OtpInput';
import { PasswordField } from './PasswordField';

interface ReauthContextValue {
  /** Ouvre la feuille (ou rejoint une demande en cours) ; `true` si l'identité est confirmée. */
  requestReauth: () => Promise<boolean>;
}

const ReauthContext = createContext<ReauthContextValue>({ requestReauth });

export const useReauth = () => useContext(ReauthContext);

/**
 * Mécanisme global de réauthentification : le client API appelle le gestionnaire sur un 403 `REAUTH_REQUIRED`,
 * la feuille s'ouvre, et la requête est rejouée une fois l'identité confirmée (promesse partagée).
 */
export function ReauthProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation('auth');
  const [open, setOpen] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const handler = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setOpen(true);
      }),
    [],
  );

  useEffect(() => {
    setReauthHandler(handler);
    return () => setReauthHandler(null);
  }, [handler]);

  const finish = useCallback((ok: boolean) => {
    setOpen(false);
    const r = resolver.current;
    resolver.current = null;
    r?.(ok);
  }, []);

  const value = useMemo(() => ({ requestReauth }), []);

  return (
    <ReauthContext.Provider value={value}>
      {children}
      <BottomSheet open={open} onClose={() => finish(false)} title={t('reauth.title')}>
        {open && <ReauthForm onDone={() => finish(true)} />}
      </BottomSheet>
    </ReauthContext.Provider>
  );
}

function ReauthForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('auth');
  const qc = useQueryClient();
  const me = useMe();
  const user = me.data?.user;
  const canPasskey = passkeysSupported() && (user ? user.passkey_count > 0 : true);
  const canPassword = user ? user.has_password : true;
  // Le serveur exige toujours un second facteur avec le mot de passe : code TOTP, ou code de secours pour un
  // compte sans application d'authentification (passkeys + mot de passe).
  const hasTotp = user ? user.totp_enabled : true;
  const needsCode = true;

  const [prepared, setPrepared] = useState<PasskeyOptionsResponse | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(!hasTotp);
  const [recovery, setRecovery] = useState('');
  const [busy, setBusy] = useState<'passkey' | 'password' | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Options préparées à l'ouverture : l'appel WebAuthn suit directement le toucher (exigence Safari iOS).
  const prepare = useCallback(() => {
    if (!canPasskey) return;
    api<PasskeyOptionsResponse>('POST', '/api/auth/reauth/passkey/options', {}, undefined, { noReauth: true })
      .then(setPrepared)
      .catch(() => setPrepared(null));
  }, [canPasskey]);
  useEffect(prepare, [prepare]);

  const success = async () => {
    await qc.invalidateQueries({ queryKey: queryKeys.me });
    onDone();
  };

  const withPasskey = async () => {
    setError(null);
    setBusy('passkey');
    try {
      const p = prepared;
      setPrepared(null);
      await reauthWithPasskey(p ?? undefined);
      await success();
    } catch (e) {
      if (!isPasskeyCancel(e)) setError(passkeyErrorMessage(e));
      prepare();
    } finally {
      setBusy(null);
    }
  };

  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!password) return setError(t('reauth.enterPassword'));
    if (needsCode && !useRecovery && code.length !== 6) return setError(t('reauth.enterCode'));
    if (needsCode && useRecovery && !isCompleteRecoveryCode(recovery)) return setError(t('reauth.recoveryFormat'));
    setError(null);
    setBusy('password');
    const body: ReauthPasswordRequest = { password };
    if (needsCode) {
      if (useRecovery) body.recovery_code = recovery;
      else body.code = code;
    }
    try {
      await api<MeResponse>('POST', '/api/auth/reauth', body);
      await success();
    } catch (err) {
      setCode('');
      setError(
        isApiError(err) && err.status === 401
          ? t('reauth.wrong')
          : errorMessage(err),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div data-testid="reauth-sheet" className="flex flex-col gap-4 pb-2">
      <p className="text-sm text-muted">{t('reauth.intro')}</p>
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}
      {canPasskey && (
        <Button size="lg" block loading={busy === 'passkey'} disabled={busy !== null} onClick={() => void withPasskey()} data-testid="reauth-passkey">
          {t('reauth.withFaceId')}
        </Button>
      )}
      {canPasskey && canPassword && (
        <div className="flex items-center gap-3 text-sm text-muted" aria-hidden="true">
          <span className="h-px flex-1 bg-border" /> {t('reauth.or')} <span className="h-px flex-1 bg-border" />
        </div>
      )}
      {canPassword && (
        <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
          <PasswordField
            label={t('reauth.password')}
            name="password"
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
            data-testid="reauth-password"
          />
          {needsCode &&
            (useRecovery ? (
              <Input
                label={t('reauth.recoveryCode')}
                value={recovery}
                onChange={(e) => setRecovery(normalizeRecoveryCode(e.target.value))}
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                autoComplete="off"
                placeholder={t('reauth.recoveryPlaceholder')}
                data-testid="reauth-code"
              />
            ) : (
              <OtpInput id="reauth-otp" value={code} onChange={(v) => setCode(normalizeOtp(v))} testId="reauth-code" />
            ))}
          {needsCode && hasTotp && (
            <button
              type="button"
              className="min-h-touch self-start text-sm font-semibold text-accent"
              onClick={() => {
                setUseRecovery((v) => !v);
                setError(null);
              }}
            >
              {useRecovery ? t('reauth.useAppCode') : t('reauth.useRecovery')}
            </button>
          )}
          <Button
            type="submit"
            size="lg"
            block
            variant={canPasskey ? 'secondary' : 'primary'}
            loading={busy === 'password'}
            disabled={busy !== null}
            data-testid="reauth-submit"
          >
            {t('reauth.confirm')}
          </Button>
        </form>
      )}
    </div>
  );
}
