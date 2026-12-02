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
  passwordDescription = 'Avec une application d’authentification (code à 6 chiffres).',
}: CredentialChoiceProps) {
  const supported = passkeysSupported();
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium text-muted">Comment voulez-vous vous connecter ?</legend>
      <div role="radiogroup" aria-label="Méthode de connexion" className="flex flex-col gap-3">
        <ChoiceCard
          selected={method === 'passkey'}
          onSelect={() => supported && onMethod('passkey')}
          title="Face ID / passkey (recommandé)"
          description={
            supported
              ? 'Aucun mot de passe : Face ID ou Touch ID suffit.'
              : 'Non disponible sur ce navigateur : choisissez un mot de passe.'
          }
          testId={`${testIdPrefix}-choose-passkey`}
          className={supported ? undefined : 'opacity-50'}
        />
        <ChoiceCard
          selected={method === 'password'}
          onSelect={() => onMethod('password')}
          title="Mot de passe"
          description={passwordDescription}
          testId={`${testIdPrefix}-choose-password`}
        />
      </div>
      {method === 'password' && (
        <PasswordField
          label="Mot de passe"
          name="new-password"
          autoComplete="new-password"
          value={password}
          onChange={onPassword}
          username={username}
          showStrength
          hint="Une phrase de plusieurs mots est idéale. Les mots de passe trop courants sont refusés."
          error={passwordError}
          data-testid={`${testIdPrefix}-password`}
        />
      )}
    </fieldset>
  );
}
