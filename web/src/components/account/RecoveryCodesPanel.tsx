import { useId, useState } from 'react';
import { Button } from '../Button';
import { CopyButton } from './CopyButton';
import { downloadFile, recoveryCodesText } from '../../lib/accountRules';

interface RecoveryCodesPanelProps {
  codes: string[];
  username: string | null;
  onContinue: () => void;
  continueLabel?: string;
}

/**
 * Codes de secours affichés une seule fois : copier, télécharger en .txt, et case « Je les ai mis en lieu sûr »
 * obligatoire avant de continuer.
 */
export function RecoveryCodesPanel({ codes, username, onContinue, continueLabel = 'Continuer' }: RecoveryCodesPanelProps) {
  const [ack, setAck] = useState(false);
  const ackId = useId();
  const text = recoveryCodesText(codes, username);
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
        <p className="font-semibold text-carbs">Ces codes ne seront plus jamais affichés.</p>
        <p className="mt-1 text-text">
          Chacun permet une seule connexion si vous perdez l’accès à votre passkey ou à votre application
          d’authentification. Rangez-les dans un gestionnaire de mots de passe ou imprimez-les.
        </p>
      </div>
      <ol
        data-testid="recovery-codes"
        className="grid grid-cols-2 gap-2 rounded-xl bg-surface2 p-3 font-mono text-lg tabular-nums tracking-wider"
        aria-label="Codes de secours"
      >
        {codes.map((c) => (
          <li key={c} className="select-all text-center">
            {c}
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-3">
        <CopyButton text={text} label="Copier" successMessage="Codes copiés." />
        <Button
          variant="secondary"
          onClick={() => downloadFile(`fitwebapp-codes-de-secours${username ? `-${username}` : ''}.txt`, text)}
        >
          Télécharger (.txt)
        </Button>
      </div>
      <label htmlFor={ackId} className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl bg-surface p-3">
        <input
          id={ackId}
          type="checkbox"
          data-testid="recovery-ack"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          className="h-6 w-6 shrink-0 accent-[#C6FF3D]"
        />
        <span>Je les ai mis en lieu sûr</span>
      </label>
      <Button size="lg" block disabled={!ack} onClick={onContinue} data-testid="recovery-continue">
        {continueLabel}
      </Button>
    </div>
  );
}
