import { useTranslation } from 'react-i18next';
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
export function RecoveryCodesPanel({ codes, username, onContinue, continueLabel }: RecoveryCodesPanelProps) {
  const { t } = useTranslation(['auth', 'common']);
  const [ack, setAck] = useState(false);
  const ackId = useId();
  const text = recoveryCodesText(codes, username);
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-xl border border-carbs/40 bg-carbs/10 p-3 text-sm">
        <p className="font-semibold text-carbs">{t('recoveryCodes.warningTitle')}</p>
        <p className="mt-1 text-text">{t('recoveryCodes.warningText')}</p>
      </div>
      <ol
        data-testid="recovery-codes"
        className="grid grid-cols-2 gap-2 rounded-xl bg-surface2 p-3 font-mono text-lg tabular-nums tracking-wider"
        aria-label={t('recoveryCodes.listLabel')}
      >
        {codes.map((c) => (
          <li key={c} className="select-all text-center">
            {c}
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-3">
        <CopyButton text={text} label={t('recoveryCodes.copy')} successMessage={t('recoveryCodes.copied')} />
        <Button
          variant="secondary"
          onClick={() => downloadFile(`${t('recoveryCodes.fileName')}${username ? `-${username}` : ''}.txt`, text)}
        >
          {t('recoveryCodes.download')}
        </Button>
      </div>
      <label htmlFor={ackId} className="flex min-h-touch cursor-pointer items-center gap-3 rounded-xl bg-surface p-3">
        <input
          id={ackId}
          type="checkbox"
          data-testid="recovery-ack"
          checked={ack}
          onChange={(e) => setAck(e.target.checked)}
          className="h-6 w-6 shrink-0 accent-accent"
        />
        <span>{t('recoveryCodes.ack')}</span>
      </label>
      <Button size="lg" block disabled={!ack} onClick={onContinue} data-testid="recovery-continue">
        {continueLabel ?? t('common:actions.continue')}
      </Button>
    </div>
  );
}
