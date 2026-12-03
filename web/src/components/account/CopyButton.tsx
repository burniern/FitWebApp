import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { Button, type ButtonProps } from '../Button';
import { useToast } from '../Toast';
import { copyText } from '../../lib/accountRules';

interface CopyButtonProps extends Omit<ButtonProps, 'onClick'> {
  text: string;
  label?: string;
  successMessage?: string;
}

/** Copie un texte dans le presse-papiers avec retour visuel. */
export function CopyButton({ text, label, successMessage, ...rest }: CopyButtonProps) {
  const { t } = useTranslation('auth');
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  return (
    <Button
      variant="secondary"
      {...rest}
      onClick={async () => {
        const ok = await copyText(text);
        if (ok) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
          toast.show(successMessage ?? t('copy.success'), { variant: 'success' });
        } else {
          toast.show(t('copy.failed'), { variant: 'error' });
        }
      }}
    >
      {copied ? t('copy.done') : (label ?? t('copy.label'))}
    </Button>
  );
}
