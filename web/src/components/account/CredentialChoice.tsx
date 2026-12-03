import { useTranslation } from 'react-i18next';
import { ChoiceCard } from '../ChoiceCard';
import { PasswordField } from './PasswordField';
import { passkeysSupported } from '../../lib/passkey';

export type CredentialMethod = 'passkey' | 'password';

interface CredentialChoiceProps {
  method: CredentialMethod;
  onMethod: (m: CredentialMethod) => void;
  password: string;
  onPassword: (v: string) => void;
  username?: string;
  passwordError?: string | null;
  /** Préfixe des data-testid (`<prefix>-choose-passkey`, `<prefix>-password`…). */
  testIdPrefix?: string;
  passwordDescription?: string;
}

/** Choix « Face ID / passkey (recommandé) » ou « Mot de passe » (avec indicateur de robustesse). */
export function CredentialChoice({
  method,
  onMethod,
  password,
  onPassword,
  username,
  passwordError,
  testIdPrefix = 'inv',
  passwordDescription,
}: CredentialChoiceProps) {
  const { t } = useTranslation('auth');
  const supported = passkeysSupported();
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium text-muted">{t('credentials.legend')}</legend>
      <div role="radiogroup" aria-label={t('credentials.methodLabel')} className="flex flex-col gap-3">
        <ChoiceCard
          selected={method === 'passkey'}
          onSelect={() => supported && onMethod('passkey')}
          title={t('credentials.passkeyTitle')}
          description={
            supported
              ? t('credentials.passkeyDesc')
              : t('credentials.passkeyUnsupported')
          }
          testId={`${testIdPrefix}-choose-passkey`}
          className={supported ? undefined : 'opacity-50'}
        />
        <ChoiceCard
          selected={method === 'password'}
          onSelect={() => onMethod('password')}
          title={t('credentials.passwordTitle')}
          description={passwordDescription ?? t('credentials.passwordDesc')}
          testId={`${testIdPrefix}-choose-password`}
        />
      </div>
      {method === 'password' && (
        <PasswordField
          label={t('credentials.password')}
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={onPassword}
          username={username}
          showStrength
          hint={t('credentials.passwordHint')}
          error={passwordError}
          data-testid={`${testIdPrefix}-password`}
        />
      )}
    </fieldset>
  );
}
