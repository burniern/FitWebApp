import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, isApiError } from '../../api/client';
import type { RecoveryCodesResponse } from '@shared/types';
import { useAddPasskey, useTotpEnable, useTotpSetup } from '../../api/account';
import { groupSecret } from '../../lib/accountRules';
import { defaultPasskeyName, isPasskeyCancel, passkeyErrorMessage, passkeysSupported, PASSKEY_UNSUPPORTED_MESSAGE } from '../../lib/passkey';
import { Button } from '../Button';
import { Input } from '../Input';
import { Spinner } from '../Spinner';
import { CopyButton } from './CopyButton';
import { OtpInput } from './OtpInput';
import { QrCode } from './QrCode';

/** Nouveaux codes de secours (si la réponse d'activation n'en contenait pas). */
export async function fetchFreshRecoveryCodes(): Promise<string[] | null> {
  const { recovery_codes } = await api<RecoveryCodesResponse>('POST', '/api/account/recovery-codes', {});
  return recovery_codes.length ? recovery_codes : null;
}

/** Enregistrement d'une passkey (le toucher sur le bouton déclenche Face ID). */
export function PasskeySetupFlow({
  onDone,
  submitLabel = 'Créer ma passkey',
}: {
  onDone: (recoveryCodes: string[] | null) => void;
  submitLabel?: string;
}) {
  const [name, setName] = useState(() => defaultPasskeyName());
  const [error, setError] = useState<string | null>(null);
  const add = useAddPasskey();
  const supported = passkeysSupported();

  if (!supported) {
    return (
      <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
        {PASSKEY_UNSUPPORTED_MESSAGE}
      </p>
    );
  }

  const create = () => {
    setError(null);
    add.mutate(name.trim() || defaultPasskeyName(), {
      onSuccess: (r) => onDone(r.recovery_codes),
      onError: (e) => {
        if (isPasskeyCancel(e)) setError('Création annulée. Touchez le bouton pour réessayer.');
        else setError(passkeyErrorMessage(e));
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted">
        Votre iPhone crée une clé de connexion protégée par Face ID, synchronisée dans votre trousseau iCloud.
        Aucun mot de passe à retenir, impossible à hameçonner.
      </p>
      <Input
        label="Nom de cette passkey"
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
        hint="Pour la reconnaître dans la liste (ex. « iPhone de Léa »)."
        data-testid="passkey-name"
      />
      {error && (
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {error}
        </p>
      )}
      <Button size="lg" block loading={add.isPending} onClick={create} data-testid="setup-passkey">
        {submitLabel}
      </Button>
    </div>
  );
}

/** Activation de l'application d'authentification : QR code local, secret groupé par 4, code de vérification. */
export function TotpSetupFlow({ onDone }: { onDone: (recoveryCodes: string[] | null) => void }) {
  const setup = useTotpSetup();
  const enable = useTotpEnable();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { mutate: startSetup } = setup;
  const started = useRef(false);

  useEffect(() => {
    // Une seule génération de secret (double effet de React StrictMode en développement).
    if (started.current) return;
    started.current = true;
    startSetup();
  }, [startSetup]);

  if (setup.isPending || setup.isIdle) {
    return (
      <div className="flex justify-center py-8 text-accent">
        <Spinner />
      </div>
    );
  }
  if (setup.isError) {
    return (
      <div className="flex flex-col gap-3">
        <p role="alert" className="rounded-xl bg-danger/15 p-3 text-sm text-danger">
          {errorMessage(setup.error)}
        </p>
        <Button variant="secondary" block onClick={() => setup.mutate()}>
          Réessayer
        </Button>
      </div>
    );
  }
  const data = setup.data;

  const verify = (value: string) => {
    if (value.length !== 6 || enable.isPending) return;
    setError(null);
    enable.mutate(value, {
      onSuccess: (codes) => onDone(codes),
      onError: (e) => {
        setCode('');
        setError(isApiError(e) && (e.status === 400 || e.status === 401 || e.code === 'VALIDATION') ? 'Code incorrect. Vérifiez l’heure de votre téléphone et réessayez.' : errorMessage(e));
      },
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
        <li>Ouvrez votre application d’authentification (Mots de passe d’iOS, Google Authenticator, 1Password…).</li>
        <li>Scannez ce QR code, ou saisissez la clé ci-dessous.</li>
        <li>Saisissez le code à 6 chiffres affiché.</li>
      </ol>
      <QrCode value={data.otpauth_uri} label="QR code à scanner avec l’application d’authentification" testId="totp-qr" />
      <div className="rounded-xl bg-surface2 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Clé de configuration</p>
        <p data-testid="totp-secret" className="mt-1 select-all break-words font-mono text-lg tracking-wider">
          {groupSecret(data.secret)}
        </p>
        <CopyButton text={data.secret} label="Copier la clé" className="mt-2 w-full" successMessage="Clé copiée." />
      </div>
      <a
        href={data.otpauth_uri}
        className="flex min-h-[48px] items-center justify-center rounded-xl border border-border px-4 py-2 text-center text-sm font-semibold text-accent"
      >
        Ouvrir dans l’application d’authentification de cet appareil
      </a>
      <OtpInput
        id="totp-verify"
        label="Code de vérification"
        value={code}
        onChange={setCode}
        onComplete={verify}
        error={error}
        testId="totp-verify-input"
      />
      <Button
        size="lg"
        block
        loading={enable.isPending}
        disabled={code.length !== 6}
        onClick={() => verify(code)}
        data-testid="totp-verify-submit"
      >
        Activer
      </Button>
    </div>
  );
}
