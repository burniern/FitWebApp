import { useEffect, useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import { useUpdateAccount } from '../../api/account';
import { BottomSheet, Button, Card, ErrorState, Input, PageHeader, PageSpinner, useToast } from '../../components';
import { EmailChangeForm } from '../../components/account/EmailChangeForm';
import { usePublicConfig, useResendVerification } from '../../api/public';
import { cn } from '../../lib/cn';
import { displayNameError, DISPLAY_NAME_RULES } from '../../lib/accountRules';
import { ROLE_LABELS } from '../../lib/audit';
import { formatDay } from '../../lib/datetime';

const EMAIL_TEXTS = {
  title: 'Adresse e-mail',
  verified: 'Vérifiée',
  unverified: 'Non vérifiée',
  none: 'Aucune adresse e-mail. Ajoutez-en une pour pouvoir réinitialiser votre mot de passe en cas d’oubli.',
  unverifiedHint: 'Ouvrez le lien reçu par e-mail pour confirmer cette adresse.',
  change: 'Changer d’adresse',
  add: 'Ajouter une adresse e-mail',
  resend: 'Renvoyer l’e-mail de vérification',
  resent: 'E-mail de vérification renvoyé.',
  sent: (email: string) => `Lien de vérification envoyé à ${email}.`,
} as const;

/** `/profil/compte` : e-mail, nom affiché (modifiable), nom d'utilisateur, rôle. */
export function AccountPage() {
  const me = useMe();
  const toast = useToast();
  const update = useUpdateAccount();
  const resend = useResendVerification();
  const config = usePublicConfig();
  const emailsEnabled = config.data?.emails_enabled === true;
  const [changingEmail, setChangingEmail] = useState(false);
  const user = me.data?.user;
  const [name, setName] = useState(user?.display_name ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) setName(user.display_name);
  }, [user]);

  if (me.isPending) return <PageSpinner />;
  if (me.isError || !user) {
    return (
      <>
        <PageHeader title="Mon compte" back />
        <ErrorState error={me.error} onRetry={() => void me.refetch()} />
      </>
    );
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    const err = displayNameError(name);
    setError(err);
    if (err) return;
    update.mutate(
      { display_name: name.trim() },
      {
        onSuccess: () => toast.show('Nom affiché enregistré.', { variant: 'success' }),
        onError: (x) => setError(errorMessage(x)),
      },
    );
  };

  const rows: Array<[string, string]> = [
    ['Nom d’utilisateur', user.username],
    ['Rôle', ROLE_LABELS[user.role]],
    ['Membre depuis', formatDay(user.created_at)],
  ];

  return (
    <>
      <PageHeader title="Mon compte" back />
      <div className="flex flex-col gap-4">
        <Card title="Identité">
          <dl className="flex flex-col gap-3">
            {rows.map(([k, v]) => (
              <div key={k} className="flex items-baseline justify-between gap-3">
                <dt className="text-sm text-muted">{k}</dt>
                <dd className="truncate font-medium" data-testid={k === 'Nom d’utilisateur' ? 'account-username' : undefined}>
                  {v}
                </dd>
              </div>
            ))}
          </dl>
        </Card>
        <Card
          title={EMAIL_TEXTS.title}
          action={
            user.email ? (
              <span
                className={cn(
                  'rounded-full px-2.5 py-0.5 text-xs font-semibold',
                  user.email_verified ? 'bg-accent/15 text-accent' : 'bg-carbs/15 text-carbs',
                )}
                data-testid="account-email-status"
              >
                {user.email_verified ? EMAIL_TEXTS.verified : EMAIL_TEXTS.unverified}
              </span>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-3">
            {user.email ? (
              <p className="break-all font-medium" data-testid="account-email">
                {user.email}
              </p>
            ) : (
              <p className="text-sm text-muted">{EMAIL_TEXTS.none}</p>
            )}
            {user.email && !user.email_verified && emailsEnabled && (
              <>
                <p className="text-sm text-muted">{EMAIL_TEXTS.unverifiedHint}</p>
                <Button
                  variant="secondary"
                  block
                  loading={resend.isPending}
                  data-testid="account-email-resend"
                  onClick={() =>
                    resend.mutate(undefined, {
                      onSuccess: () => toast.show(EMAIL_TEXTS.resent, { variant: 'success' }),
                      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                    })
                  }
                >
                  {EMAIL_TEXTS.resend}
                </Button>
              </>
            )}
            <Button variant={user.email ? 'ghost' : 'primary'} block onClick={() => setChangingEmail(true)} data-testid="account-email-change">
              {user.email ? EMAIL_TEXTS.change : EMAIL_TEXTS.add}
            </Button>
          </div>
        </Card>
        <Card title="Nom affiché">
          <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
            <Input
              label="Nom affiché"
              value={name}
              maxLength={40}
              autoComplete="nickname"
              onChange={(e) => setName(e.target.value)}
              hint={DISPLAY_NAME_RULES}
              error={error}
              data-testid="account-display-name"
            />
            <Button type="submit" block loading={update.isPending} disabled={name.trim() === user.display_name} data-testid="account-save">
              Enregistrer
            </Button>
          </form>
        </Card>
      </div>
      <BottomSheet
        open={changingEmail}
        onClose={() => setChangingEmail(false)}
        title={user.email ? EMAIL_TEXTS.change : EMAIL_TEXTS.add}
      >
        {changingEmail && (
          <EmailChangeForm
            current={user.email}
            onDone={(email) => {
              setChangingEmail(false);
              toast.show(EMAIL_TEXTS.sent(email), { variant: 'success' });
            }}
          />
        )}
      </BottomSheet>
    </>
  );
}
