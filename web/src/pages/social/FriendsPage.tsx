import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PSEUDO_MAX, PSEUDO_MIN } from '@shared/social';
import type { SocialSearchResponse } from '@shared/types';
import { errorMessage } from '../../api/client';
import {
  useAcceptFriendRequest,
  useCancelFriendRequest,
  useDeclineFriendRequest,
  useFriends,
  useSaveSocialProfile,
  useSearchPseudo,
  useSendFriendRequest,
  useSocialProfile,
  useUnblockPerson,
} from '../../api/social';
import { Button, Card, ErrorState, Input, PageHeader, Switch, useWideLayout } from '../../components';
import { IconProfile, IconShare, IconTraining } from '../../components/icons';
import { formatDay } from '../../lib/datetime';
import { LinkRow, ListCard, Loading, Row, useRun } from './ui';

/** Amis : pseudo, confidentialité, recherche d'un pseudo exact, demandes, amis, comptes bloqués. */
export function FriendsPage() {
  const { t } = useTranslation('social');
  const profile = useSocialProfile();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('friends.title')} subtitle={t('friends.subtitle')} back />
      {profile.isPending ? (
        <Loading />
      ) : profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 pb-6 lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-4">
            <PseudoCard pseudo={profile.data.pseudo} discoverable={profile.data.discoverable} showWorkouts={profile.data.show_workouts} />
            <nav aria-label={t('friends.more')}>
              <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
                <LinkRow to="/profil/groupes" title={t('groups.title')} icon={<IconProfile size={22} />} testId="social-groups-link" />
                <LinkRow to="/profil/defis" title={t('challenges.title')} icon={<IconTraining size={22} />} testId="social-challenges-link" />
                <LinkRow to="/profil/partages" title={t('shares.title')} detail={t('shares.subtitle')} icon={<IconShare size={22} />} testId="social-shares-link" />
              </ul>
            </nav>
          </div>
          {profile.data.pseudo ? <FriendLists /> : <p className="text-muted">{t('friends.choosePseudoFirst')}</p>}
        </div>
      )}
    </>
  );
}

function PseudoCard({ pseudo, discoverable, showWorkouts }: { pseudo: string | null; discoverable: boolean; showWorkouts: boolean }) {
  const { t } = useTranslation('social');
  const save = useSaveSocialProfile();
  const run = useRun();
  const [draft, setDraft] = useState(pseudo ?? '');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(pseudo ?? ''), [pseudo]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    save.mutate({ pseudo: draft }, { onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <Card title={t('pseudo.title')}>
      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <Input
          label={t('pseudo.label')}
          hint={t('pseudo.hint', { min: PSEUDO_MIN, max: PSEUDO_MAX })}
          value={draft}
          maxLength={PSEUDO_MAX}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => setDraft(e.target.value)}
          error={error}
          data-testid="pseudo-input"
        />
        <Button type="submit" loading={save.isPending} disabled={draft.trim() === (pseudo ?? '')} data-testid="pseudo-save">
          {t('pseudo.save')}
        </Button>
      </form>
      {pseudo && (
        <div className="mt-4 flex flex-col gap-2 border-t border-divider pt-3">
          <SwitchRow
            label={t('pseudo.discoverable')}
            detail={t('pseudo.discoverableHint')}
            checked={discoverable}
            onChange={(v) => run(save, { discoverable: v })}
            testId="social-discoverable"
          />
          <SwitchRow
            label={t('pseudo.showWorkouts')}
            detail={t('pseudo.showWorkoutsHint')}
            checked={showWorkouts}
            onChange={(v) => run(save, { show_workouts: v })}
            testId="social-show-workouts"
          />
        </div>
      )}
      <p className="mt-3 text-sm text-muted">{t('pseudo.privacy')}</p>
    </Card>
  );
}

export function SwitchRow({
  label,
  detail,
  checked,
  onChange,
  testId,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  testId: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{label}</p>
        {detail && <p className="text-sm text-muted">{detail}</p>}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} data-testid={testId} />
    </div>
  );
}

function FriendLists() {
  const { t } = useTranslation('social');
  const friends = useFriends();
  const accept = useAcceptFriendRequest();
  const decline = useDeclineFriendRequest();
  const cancel = useCancelFriendRequest();
  const unblock = useUnblockPerson();
  const run = useRun();
  if (friends.isPending) return <Loading />;
  if (friends.isError) return <ErrorState error={friends.error} onRetry={() => void friends.refetch()} />;
  const d = friends.data;
  return (
    <div className="flex flex-col gap-4">
      <SearchCard />
      {d.incoming.length > 0 && (
        <ListCard title={t('friends.incoming')} testId="friend-incoming">
          {d.incoming.map((r) => (
            <Row
              key={r.id}
              title={r.person.pseudo}
              detail={formatDay(r.created_at)}
              testId={`incoming-${r.person.pseudo}`}
              actions={
                <>
                  <Button onClick={() => run(accept, r.id, t('friends.accepted', { pseudo: r.person.pseudo }))} data-testid="request-accept">
                    {t('friends.accept')}
                  </Button>
                  <Button variant="secondary" onClick={() => run(decline, r.id)} data-testid="request-decline">
                    {t('friends.decline')}
                  </Button>
                </>
              }
            />
          ))}
        </ListCard>
      )}
      <ListCard title={t('friends.list')} empty={t('friends.none')} testId="friend-list">
        {d.friends.map((f) => (
          <LinkRow
            key={f.public_id}
            to={`/profil/amis/${f.public_id}`}
            title={f.pseudo}
            detail={t('friends.since', { date: formatDay(f.since) })}
            testId={`friend-${f.pseudo}`}
          />
        ))}
      </ListCard>
      {d.outgoing.length > 0 && (
        <ListCard title={t('friends.outgoing')} testId="friend-outgoing">
          {d.outgoing.map((r) => (
            <Row
              key={r.id}
              title={r.person.pseudo}
              detail={t('friends.pending')}
              actions={
                <Button variant="secondary" onClick={() => run(cancel, r.id)}>
                  {t('friends.cancel')}
                </Button>
              }
            />
          ))}
        </ListCard>
      )}
      {d.blocked.length > 0 && (
        <ListCard title={t('friends.blocked')} testId="friend-blocked">
          {d.blocked.map((b) => (
            <Row
              key={b.public_id}
              title={b.pseudo}
              actions={
                <Button variant="secondary" onClick={() => run(unblock, b.public_id, t('friends.unblocked'))} data-testid={`unblock-${b.pseudo}`}>
                  {t('friends.unblock')}
                </Button>
              }
            />
          ))}
        </ListCard>
      )}
    </div>
  );
}

/** Recherche d'un pseudo exact : un seul résultat ou « aucun compte trouvable » (jamais de liste). */
function SearchCard() {
  const { t } = useTranslation('social');
  const search = useSearchPseudo();
  const send = useSendFriendRequest();
  const run = useRun();
  const [q, setQ] = useState('');
  const [result, setResult] = useState<SocialSearchResponse['result'] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    setError(null);
    search.mutate(q.trim(), { onSuccess: (r) => setResult(r.result), onError: (err) => setError(errorMessage(err)) });
  };
  return (
    <Card title={t('search.title')}>
      <form onSubmit={submit} className="flex flex-col gap-3" role="search">
        <Input
          label={t('search.label')}
          hint={t('search.hint')}
          value={q}
          maxLength={PSEUDO_MAX + 4}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(e) => {
            setQ(e.target.value);
            setResult(undefined);
          }}
          error={error}
          data-testid="friend-search-input"
        />
        <Button type="submit" variant="secondary" loading={search.isPending} data-testid="friend-search-submit">
          {t('search.submit')}
        </Button>
      </form>
      <div aria-live="polite" className="mt-3">
        {result === null && <p data-testid="friend-search-none">{t('search.none')}</p>}
        {result && (
          <div className="flex flex-wrap items-center gap-3" data-testid="friend-search-result">
            <p className="min-w-0 flex-1 font-semibold">{result.pseudo}</p>
            {result.relation === 'none' ? (
              <Button
                onClick={() =>
                  run(send, result.public_id, undefined, (r) => {
                    setResult({ ...result, relation: r.friend ? 'friend' : 'request_sent' });
                  })
                }
                loading={send.isPending}
                data-testid="friend-request-send"
              >
                {t('search.add')}
              </Button>
            ) : (
              <p className="text-muted">{t(`search.relation.${result.relation}`)}</p>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
