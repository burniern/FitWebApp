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
export function CopyButton({ text, label = 'Copier', successMessage = 'Copié dans le presse-papiers.', ...rest }: CopyButtonProps) {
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
          toast.show(successMessage, { variant: 'success' });
        } else {
          toast.show('Copie impossible : sélectionnez le texte et copiez-le manuellement.', { variant: 'error' });
        }
      }}
    >
      {copied ? 'Copié' : label}
    </Button>
  );
}
