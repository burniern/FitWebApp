import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { isApiError } from '../../api/client';
import { useBlockPerson, usePerson, useRemoveFriend } from '../../api/social';
import { Button, ConfirmSheet, EmptyState, ErrorState, PageHeader } from '../../components';
import { activityLabel } from '../../lib/cardio';
import { formatDay } from '../../lib/datetime';
import { formatDurationText } from '../../lib/format';
import { ListCard, Loading, Row, useRun } from './ui';

/** Ami ou membre d'un groupe commun : pseudo et séances terminées (nom, date, durée) seulement. */
export function PersonPage() {
  const { t } = useTranslation('social');
  const { publicId = '' } = useParams();
  const navigate = useNavigate();
  const person = usePerson(publicId);
  const remove = useRemoveFriend();
  const block = useBlockPerson();
  const run = useRun();
  const [confirm, setConfirm] = useState<'remove' | 'block' | null>(null);

  if (person.isPending) return <Loading />;
  if (person.isError) {
    return (
      <>
        <PageHeader title={t('person.title')} back />
        {isApiError(person.error) && person.error.status === 404 ? (
          <EmptyState title={t('person.notFound')} description={t('person.notFoundHint')} />
        ) : (
          <ErrorState error={person.error} onRetry={() => void person.refetch()} />
        )}
      </>
    );
  }
  const p = person.data;
  const done = () => navigate('/profil/amis', { replace: true });
  return (
    <>
      <PageHeader title={p.person.pseudo} subtitle={t(`search.relation.${p.relation}`)} back />
      <div className="flex flex-col gap-4 pb-6">
        <ListCard
          title={t('person.activities')}
          empty={p.shows_workouts ? t('person.noActivity') : t('person.hidden')}
          testId="person-activities"
        >
          {p.activities.map((a, i) => (
            <Row
              key={i}
              title={a.kind === 'workout' ? a.name ?? t('person.workout') : a.activity ? activityLabel(a.activity) : t('person.cardio')}
              detail={[formatDay(a.date), a.duration_s ? formatDurationText(a.duration_s) : null].filter(Boolean).join(' · ')}
            />
          ))}
        </ListCard>
        <p className="text-sm text-muted">{t('person.privacy')}</p>
        <div className="flex flex-col gap-3 sm:flex-row">
          {p.relation === 'friend' && (
            <Button variant="secondary" block onClick={() => setConfirm('remove')} data-testid="friend-remove">
              {t('person.remove')}
            </Button>
          )}
          <Button variant="danger" block onClick={() => setConfirm('block')} data-testid="person-block">
            {t('person.block')}
          </Button>
        </div>
      </div>
      <ConfirmSheet
        open={confirm === 'remove'}
        title={t('person.removeTitle', { pseudo: p.person.pseudo })}
        message={t('person.removeMessage')}
        confirmLabel={t('person.remove')}
        loading={remove.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(remove, p.person.public_id, t('person.removed'), done)}
      />
      <ConfirmSheet
        open={confirm === 'block'}
        title={t('person.blockTitle', { pseudo: p.person.pseudo })}
        message={t('person.blockMessage')}
        confirmLabel={t('person.block')}
        loading={block.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(block, p.person.public_id, t('person.blocked'), done)}
      />
    </>
  );
}
