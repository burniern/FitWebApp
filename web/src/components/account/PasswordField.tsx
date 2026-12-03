import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Input, type InputProps } from '../Input';
import { assessPassword } from '../../lib/accountRules';
import { cn } from '../../lib/cn';

interface PasswordFieldProps extends Omit<InputProps, 'type' | 'suffix' | 'onChange' | 'value'> {
  value: string;
  onChange: (v: string) => void;
  /** Affiche l'indicateur de robustesse (création / changement de mot de passe). */
  showStrength?: boolean;
  username?: string;
}

/** Champ mot de passe avec bouton Afficher/Masquer et indicateur de robustesse optionnel (longueur seulement). */
export function PasswordField({ value, onChange, showStrength, username, hint, ...rest }: PasswordFieldProps) {
  const { t } = useTranslation('auth');
  const [visible, setVisible] = useState(false);
  const a = assessPassword(value, username);
  const colors = ['bg-danger', 'bg-carbs', 'bg-protein', 'bg-accent'];
  return (
    <div className="flex flex-col gap-2">
      <Input
        {...rest}
        type={visible ? 'text' : 'password'}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        hint={showStrength ? undefined : hint}
        suffix={
          <button
            type="button"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? t('password.hide') : t('password.show')}
            aria-pressed={visible}
            className="-me-3 min-h-[44px] min-w-touch px-2 text-sm font-semibold text-accent"
          >
            {visible ? t('password.hideShort') : t('password.showShort')}
          </button>
        }
      />
      {showStrength && (
        <div aria-live="polite">
          <div className="flex gap-1" aria-hidden="true">
            {[0, 1, 2].map((i) => (
              <span
                key={i}
                className={cn('h-1.5 flex-1 rounded-full', i < a.score ? colors[a.score] : value ? 'bg-danger/40' : 'bg-border')}
              />
            ))}
          </div>
          <p className={cn('mt-1 text-sm', a.valid ? 'text-muted' : value ? 'text-danger' : 'text-muted')}>
            {a.label}
          </p>
          {hint && <p className="text-sm text-muted">{hint}</p>}
        </div>
      )}
    </div>
  );
}
