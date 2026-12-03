import i18n, { lazyTexts } from '../../i18n';
import { useTranslation } from 'react-i18next';
import { useEffect, useState, type FormEvent } from 'react';
import { errorMessage } from '../../api/client';
import { useMe } from '../../api/hooks';
import { useUpdateAccount } from '../../api/account';
import { BottomSheet, Button, Card, ErrorState, Input, PageHeader, PageSpinner, useToast } from '../../components';
import { EmailChangeForm } from '../../components/account/EmailChangeForm';
import { usePublicConfig, useResendVerification } from '../../api/public';
import { cn } from '../../lib/cn';
import { displayNameError, RULES } from '../../lib/accountRules';
import { ROLE_LABELS } from '../../lib/audit';
import { formatDay } from '../../lib/datetime';

const EMAIL_TEXTS = lazyTexts(() => ({
  title: i18n.t('auth:accountEmail.title'),
  verified: i18n.t('auth:accountEmail.verified'),
  unverified: i18n.t('auth:accountEmail.unverified'),
  none: i18n.t('auth:accountEmail.none'),
  unverifiedHint: i18n.t('auth:accountEmail.unverifiedHint'),
  change: i18n.t('auth:accountEmail.change'),
  add: i18n.t('auth:accountEmail.add'),
  resend: i18n.t('auth:accountEmail.resend'),
  resent: i18n.t('auth:accountEmail.resent'),
  sent: (email: string) => i18n.t('auth:accountEmail.sent', { email }),
}));

/** `/profil/compte` : e-mail, nom affiché (modifiable), nom d'utilisateur, rôle. */
export function AccountPage() {
  const { t } = useTranslation(['auth', 'common']);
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
        <PageHeader title={t('account.title')} back />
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
        onSuccess: () => toast.show(t('account.nameSaved'), { variant: 'success' }),
        onError: (x) => setError(errorMessage(x)),
      },
    );
  };

  const rows: Array<{ key: string; label: string; value: string }> = [
    { key: 'username', label: t('account.username'), value: user.username },
    { key: 'role', label: t('account.role'), value: ROLE_LABELS[user.role] },
    { key: 'since', label: t('account.since'), value: formatDay(user.created_at) },
  ];

  return (
    <>
      <PageHeader title={t('account.title')} back />
      <div className="flex flex-col gap-4 pb-4">
        <Card title={t('account.identity')}>
          <dl className="flex flex-col gap-3">
            {rows.map((r) => (
              <div key={r.key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <dt className="text-sm text-muted">{r.label}</dt>
                <dd className="min-w-0 break-words font-medium" data-testid={r.key === 'username' ? 'account-username' : undefined}>
                  {r.value}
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
        <Card title={t('account.displayName')}>
          <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
            <Input
              label={t('account.displayName')}
              value={name}
              maxLength={40}
              autoComplete="nickname"
              onChange={(e) => setName(e.target.value)}
              hint={RULES.displayName}
              error={error}
              data-testid="account-display-name"
            />
            <Button type="submit" block loading={update.isPending} disabled={name.trim() === user.display_name} data-testid="account-save">
              {t('common:actions.save')}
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
