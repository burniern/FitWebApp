import { useEffect, useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import { useUpdateAccount } from '../../api/account';
import { Button, Card, ErrorState, Input, PageHeader, PageSpinner, useToast } from '../../components';
import { displayNameError, DISPLAY_NAME_RULES } from '../../lib/accountRules';
import { ROLE_LABELS } from '../../lib/audit';
import { formatDay } from '../../lib/datetime';

/** `/profil/compte` : nom affiché (modifiable), nom d'utilisateur, rôle. */
export function AccountPage() {
  const me = useMe();
  const toast = useToast();
  const update = useUpdateAccount();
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
    </>
  );
}
