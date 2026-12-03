import i18n, { lazyTexts } from '../../i18n';
import { useTranslation } from 'react-i18next';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/client';
import { useChangeEmail } from '../../api/public';
import { emailError, normalizeEmail } from '../../lib/signup';
import { Button } from '../Button';
import { Input } from '../Input';

const TEXTS = lazyTexts(() => ({
  label: i18n.t('auth:emailChange.label'),
  hint: i18n.t('auth:emailChange.hint'),
  same: i18n.t('auth:emailChange.same'),
  submit: i18n.t('auth:emailChange.submit'),
}));

/** Changement (ou ajout) d'adresse e-mail ; la réauthentification est demandée par le client si nécessaire. */
export function EmailChangeForm({ current, onDone }: { current: string | null; onDone: (email: string) => void }) {
  useTranslation();
  const change = useChangeEmail();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const v = normalizeEmail(email);
    const err = emailError(v) ?? (current && v.toLowerCase() === current.toLowerCase() ? TEXTS.same : null);
    setError(err);
    if (err) return;
    change.mutate(
      { email: v },
      {
        onSuccess: () => onDone(v),
        onError: (x) => setError(errorMessage(x)),
      },
    );
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3 pb-4" noValidate>
      <Input
        label={TEXTS.label}
        type="email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        hint={TEXTS.hint}
        error={error}
        data-testid="email-change-input"
      />
      <Button type="submit" block loading={change.isPending} data-testid="email-change-submit">
        {TEXTS.submit}
      </Button>
    </form>
  );
}
