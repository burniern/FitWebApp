import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { GROUP_MAX_MEMBERS, GROUP_NAME_MAX } from '@shared/social';
import { errorMessage, isApiError } from '../../api/client';
import {
  useAcceptGroupInvite,
  useCreateGroup,
  useDeclineGroupInvite,
  useDeleteGroup,
  useFriends,
  useGroup,
  useGroupInvites,
  useGroups,
  useInviteToGroup,
  useLeaveGroup,
  useRemoveGroupMember,
  useRenameGroup,
} from '../../api/social';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, PageHeader, useWideLayout } from '../../components';
import { IconPlus, IconProfile, IconTraining } from '../../components/icons';
import { formatDay } from '../../lib/datetime';
import { LinkRow, ListCard, Loading, Pill, Row, useRun } from './ui';

/** Groupes : invitations reçues, mes groupes, création. */
export function GroupsPage() {
  const { t } = useTranslation('social');
  const groups = useGroups();
  const invites = useGroupInvites();
  const accept = useAcceptGroupInvite();
  const decline = useDeclineGroupInvite();
  const create = useCreateGroup();
  const run = useRun();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  useWideLayout();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    create.mutate(name.trim(), {
      onSuccess: (g) => navigate(`/profil/groupes/${g.id}`),
      onError: (err) => setError(errorMessage(err)),
    });
  };

  return (
    <>
      <PageHeader title={t('groups.title')} subtitle={t('groups.subtitle', { max: GROUP_MAX_MEMBERS })} back />
      <div className="grid grid-cols-1 gap-4 pb-6 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          {invites.data && invites.data.length > 0 && (
            <ListCard title={t('groups.invites')} testId="group-invites">
              {invites.data.map((i) => (
                <Row
                  key={i.id}
                  title={i.group_name}
                  detail={t('groups.invitedBy', { pseudo: i.from.pseudo })}
                  actions={
                    <>
                      <Button onClick={() => run(accept, i.id, t('groups.joined'))} data-testid="group-invite-accept">
                        {t('friends.accept')}
                      </Button>
                      <Button variant="secondary" onClick={() => run(decline, i.id)}>
                        {t('friends.decline')}
                      </Button>
                    </>
                  }
                />
              ))}
            </ListCard>
          )}
          {groups.isPending ? (
            <Loading />
          ) : groups.isError ? (
            <ErrorState error={groups.error} onRetry={() => void groups.refetch()} />
          ) : (
            <ListCard title={t('groups.mine')} empty={t('groups.none')} testId="group-list">
              {groups.data.map((g) => (
                <LinkRow
                  key={g.id}
                  to={`/profil/groupes/${g.id}`}
                  title={g.name}
                  detail={t('groups.members', { count: g.member_count })}
                  icon={<IconProfile size={22} />}
                  testId={`group-${g.name}`}
                />
              ))}
            </ListCard>
          )}
        </div>
        <Card title={t('groups.create')}>
          <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
            <Input
              label={t('groups.name')}
              value={name}
              maxLength={GROUP_NAME_MAX}
              onChange={(e) => setName(e.target.value)}
              error={error}
              data-testid="group-name"
            />
            <Button type="submit" icon={<IconPlus size={20} />} disabled={!name.trim()} loading={create.isPending} data-testid="group-create">
              {t('groups.createAction')}
            </Button>
            <p className="text-sm text-muted">{t('groups.createHint')}</p>
          </form>
        </Card>
      </div>
    </>
  );
}

/** Détail d'un groupe : membres, invitations (propriétaire), défis du groupe, quitter / supprimer. */
export function GroupPage() {
  const { t } = useTranslation('social');
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const group = useGroup(id);
  const friends = useFriends();
  const invite = useInviteToGroup();
  const removeMember = useRemoveGroupMember();
  const leave = useLeaveGroup();
  const del = useDeleteGroup();
  const rename = useRenameGroup();
  const run = useRun();
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null);
  const [newName, setNewName] = useState<string | null>(null);

  if (group.isPending) return <Loading />;
  if (group.isError) {
    return (
      <>
        <PageHeader title={t('groups.title')} back />
        {isApiError(group.error) && group.error.status === 404 ? (
          <EmptyState title={t('groups.notFound')} />
        ) : (
          <ErrorState error={group.error} onRetry={() => void group.refetch()} />
        )}
      </>
    );
  }
  const g = group.data;
  const inGroup = new Set([...g.members.map((m) => m.public_id), ...g.pending.map((p) => p.public_id)]);
  const invitable = (friends.data?.friends ?? []).filter((f) => !inGroup.has(f.public_id));
  const full = g.members.length + g.pending.length >= GROUP_MAX_MEMBERS;
  const back = () => navigate('/profil/groupes', { replace: true });

  return (
    <>
      <PageHeader title={g.name} subtitle={t('groups.members', { count: g.member_count })} back />
      <div className="flex flex-col gap-4 pb-6">
        <ListCard title={t('groups.memberList')} testId="group-members">
          {g.members.map((m) => (
            <Row
              key={m.public_id}
              title={
                m.is_me ? (
                  t('groups.me', { pseudo: m.pseudo })
                ) : (
                  <Link to={`/profil/amis/${m.public_id}`} className="underline underline-offset-4">
                    {m.pseudo}
                  </Link>
                )
              }
              detail={m.is_owner ? t('groups.owner') : undefined}
              actions={
                g.is_owner && !m.is_me ? (
                  <Button variant="secondary" onClick={() => run(removeMember, { id, publicId: m.public_id })}>
                    {t('groups.removeMember')}
                  </Button>
                ) : undefined
              }
            />
          ))}
          {g.pending.map((p) => (
            <Row key={p.public_id} title={p.pseudo} detail={<Pill>{t('groups.invited')}</Pill>} />
          ))}
        </ListCard>

        {g.is_owner && (
          <Card title={t('groups.inviteFriends')}>
            {full ? (
              <p className="text-muted">{t('groups.full', { max: GROUP_MAX_MEMBERS })}</p>
            ) : invitable.length === 0 ? (
              <p className="text-muted">{t('groups.noFriendToInvite')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {invitable.map((f) => (
                  <li key={f.public_id} className="flex items-center gap-3">
                    <span className="min-w-0 flex-1 break-words font-medium">{f.pseudo}</span>
                    <Button
                      variant="secondary"
                      onClick={() => run(invite, { id, publicId: f.public_id }, t('groups.inviteSent', { pseudo: f.pseudo }))}
                      data-testid={`group-invite-${f.pseudo}`}
                    >
                      {t('groups.invite')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <ListCard title={t('challenges.title')} empty={t('groups.noChallenge')} testId="group-challenges">
          {g.challenges.map((c) => (
            <LinkRow
              key={c.id}
              to={`/profil/defis/${c.id}`}
              title={c.title}
              detail={`${formatDay(c.start_date)} – ${formatDay(c.end_date)}`}
              icon={<IconTraining size={22} />}
            />
          ))}
        </ListCard>
        <Button variant="secondary" onClick={() => navigate(`/profil/defis/nouveau?groupe=${id}`)} icon={<IconPlus size={20} />} data-testid="group-new-challenge">
          {t('challenges.create')}
        </Button>

        {g.is_owner && (
          <Card title={t('groups.rename')}>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (newName?.trim()) run(rename, { id, name: newName.trim() }, t('groups.renamed'), () => setNewName(null));
              }}
            >
              <Input label={t('groups.name')} value={newName ?? g.name} maxLength={GROUP_NAME_MAX} onChange={(e) => setNewName(e.target.value)} />
              <Button type="submit" variant="secondary" disabled={!newName?.trim() || newName.trim() === g.name}>
                {t('pseudo.save')}
              </Button>
            </form>
          </Card>
        )}

        <div className="flex flex-col gap-3 sm:flex-row">
          <Button variant="secondary" block onClick={() => setConfirm('leave')} data-testid="group-leave">
            {t('groups.leave')}
          </Button>
          {g.is_owner && (
            <Button variant="danger" block onClick={() => setConfirm('delete')} data-testid="group-delete">
              {t('groups.delete')}
            </Button>
          )}
        </div>
      </div>
      <ConfirmSheet
        open={confirm === 'leave'}
        title={t('groups.leaveTitle', { name: g.name })}
        message={g.is_owner ? t('groups.leaveOwnerMessage') : undefined}
        confirmLabel={t('groups.leave')}
        loading={leave.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(leave, id, t('groups.left'), back)}
      />
      <ConfirmSheet
        open={confirm === 'delete'}
        title={t('groups.deleteTitle', { name: g.name })}
        message={t('groups.deleteMessage')}
        loading={del.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(del, id, t('groups.deleted'), back)}
      />
    </>
  );
}
