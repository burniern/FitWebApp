import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SHARE_CATEGORIES } from '@shared/social';
import type { Share, ShareCategory } from '@shared/types';
import { errorMessage } from '../../api/client';
import {
  useAcceptShare,
  useCreateShare,
  useDeclineShare,
  useDeleteShare,
  useEndShare,
  useFriends,
  useRevokeShare,
  useShares,
  useShareViews,
} from '../../api/social';
import { Button, Card, ConfirmSheet, ErrorState, Input, PageHeader, useWideLayout } from '../../components';
import { formatDateTime, formatDay } from '../../lib/datetime';
import { formatList, todayISO } from '../../lib/format';
import { CheckRow, ListCard, Loading, Pill } from './ui';

const OPEN: ReadonlyArray<Share['status']> = ['pending', 'active'];

/** Partages avec un coach ou un proche : donnés (révocables à tout moment, consultations visibles) et reçus. */
export function SharesPage() {
  const { t } = useTranslation('social');
  const shares = useShares();
  useWideLayout();
  return (
    <>
      <PageHeader title={t('shares.title')} subtitle={t('shares.subtitle')} back />
      {shares.isPending ? (
        <Loading />
      ) : shares.isError ? (
        <ErrorState error={shares.error} onRetry={() => void shares.refetch()} />
      ) : (
        <div className="grid grid-cols-1 gap-4 pb-6 lg:grid-cols-2 lg:items-start">
          <div className="flex flex-col gap-4">
            <NewShareCard taken={new Set(shares.data.given.filter((s) => OPEN.includes(s.status)).map((s) => s.person.public_id))} />
            <ListCard title={t('shares.given')} empty={t('shares.noneGiven')} testId="shares-given">
              {shares.data.given.map((s) => (
                <GivenShare key={s.id} share={s} />
              ))}
            </ListCard>
          </div>
          <ListCard title={t('shares.received')} empty={t('shares.noneReceived')} testId="shares-received">
            {shares.data.received.map((s) => (
              <ReceivedShare key={s.id} share={s} />
            ))}
          </ListCard>
        </div>
      )}
    </>
  );
}

function useCategoriesText(): (cats: ShareCategory[]) => string {
  const { t } = useTranslation('social');
  return (cats) => formatList(cats.map((c) => t(`shares.category.${c}`)));
}

function NewShareCard({ taken }: { taken: Set<string> }) {
  const { t } = useTranslation('social');
  const friends = useFriends();
  const create = useCreateShare();
  const [friend, setFriend] = useState<string | null>(null);
  const [cats, setCats] = useState<ShareCategory[]>([]);
  const [expires, setExpires] = useState('');
  const [error, setError] = useState<string | null>(null);
  const candidates = (friends.data?.friends ?? []).filter((f) => !taken.has(f.public_id));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!friend || cats.length === 0) return;
    setError(null);
    create.mutate(
      { friend, categories: cats, expires_on: expires || null },
      {
        onSuccess: () => {
          setFriend(null);
          setCats([]);
          setExpires('');
        },
        onError: (err) => setError(errorMessage(err)),
      },
    );
  };
  return (
    <Card title={t('shares.new')}>
      <p className="mb-3 text-sm text-muted">{t('shares.newHint')}</p>
      {candidates.length === 0 ? (
        <p className="text-muted">{t('shares.noFriend')}</p>
      ) : (
        <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium text-muted">{t('shares.with')}</legend>
            {candidates.map((f) => (
              <label key={f.public_id} className="flex min-h-touch cursor-pointer items-center gap-3 px-1">
                <input type="radio" name="share-friend" className="h-6 w-6 accent-accent" checked={friend === f.public_id} onChange={() => setFriend(f.public_id)} data-testid={`share-friend-${f.pseudo}`} />
                <span className="break-words">{f.pseudo}</span>
              </label>
            ))}
          </fieldset>
          <fieldset className="flex flex-col gap-1">
            <legend className="mb-1 text-sm font-medium text-muted">{t('shares.what')}</legend>
            {SHARE_CATEGORIES.map((c) => (
              <CheckRow
                key={c}
                label={t(`shares.category.${c}`)}
                checked={cats.includes(c)}
                onChange={(v) => setCats((p) => (v ? [...p, c] : p.filter((x) => x !== c)))}
                testId={`share-cat-${c}`}
              />
            ))}
          </fieldset>
          <Input type="date" label={t('shares.expires')} hint={t('shares.expiresHint')} min={todayISO()} value={expires} onChange={(e) => setExpires(e.target.value)} data-testid="share-expires" />
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <Button type="submit" disabled={!friend || cats.length === 0} loading={create.isPending} data-testid="share-create">
            {t('shares.create')}
          </Button>
        </form>
      )}
    </Card>
  );
}

function StatusPill({ share }: { share: Share }) {
  const { t } = useTranslation('social');
  return <Pill tone={share.status === 'active' ? 'accent' : share.status === 'pending' ? 'warn' : 'muted'}>{t(`shares.status.${share.status}`)}</Pill>;
}

function GivenShare({ share: s }: { share: Share }) {
  const { t } = useTranslation('social');
  const revoke = useRevokeShare();
  const del = useDeleteShare();
  const [showViews, setShowViews] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const categoriesText = useCategoriesText();
  const views = useShareViews(s.id, showViews);
  const open = OPEN.includes(s.status);
  return (
    <li className="flex flex-col gap-2 px-4 py-3" data-testid={`share-given-${s.person.pseudo}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 break-words font-semibold">{s.person.pseudo}</p>
        <StatusPill share={s} />
      </div>
      <p className="text-sm">{categoriesText(s.categories)}</p>
      <p className="text-sm text-muted">
        {s.expires_on ? t('shares.until', { date: formatDay(s.expires_on) }) : t('shares.noExpiry')}
        {s.last_viewed_at && ` · ${t('shares.lastViewed', { date: formatDateTime(s.last_viewed_at) })}`}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" aria-expanded={showViews} onClick={() => setShowViews((v) => !v)} data-testid="share-views-toggle">
          {t('shares.views')}
        </Button>
        {open ? (
          <Button variant="danger" onClick={() => setConfirm(true)} data-testid="share-revoke">
            {t('shares.revoke')}
          </Button>
        ) : (
          <Button variant="ghost" onClick={() => del.mutate(s.id)}>
            {t('shares.remove')}
          </Button>
        )}
      </div>
      {showViews && (
        <div data-testid="share-views">
          {views.isPending ? (
            <Loading />
          ) : (views.data ?? []).length === 0 ? (
            <p className="text-sm text-muted">{t('shares.noViews')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {views.data?.map((v, i) => (
                <li key={i} className="tabular-nums">
                  {formatDateTime(v.at)} · {t(`shares.category.${v.category}`)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <ConfirmSheet
        open={confirm}
        title={t('shares.revokeTitle', { pseudo: s.person.pseudo })}
        message={t('shares.revokeMessage')}
        confirmLabel={t('shares.revoke')}
        loading={revoke.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() => revoke.mutate(s.id, { onSettled: () => setConfirm(false) })}
      />
    </li>
  );
}

function ReceivedShare({ share: s }: { share: Share }) {
  const { t } = useTranslation('social');
  const navigate = useNavigate();
  const accept = useAcceptShare();
  const decline = useDeclineShare();
  const end = useEndShare();
  const categoriesText = useCategoriesText();
  return (
    <li className="flex flex-col gap-2 px-4 py-3" data-testid={`share-received-${s.person.pseudo}`}>
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 break-words font-semibold">{s.person.pseudo}</p>
        <StatusPill share={s} />
      </div>
      <p className="text-sm">{categoriesText(s.categories)}</p>
      {s.expires_on && <p className="text-sm text-muted">{t('shares.until', { date: formatDay(s.expires_on) })}</p>}
      <div className="flex flex-wrap gap-2">
        {s.status === 'pending' ? (
          <>
            <Button onClick={() => accept.mutate(s.id)} loading={accept.isPending} data-testid="share-accept">
              {t('friends.accept')}
            </Button>
            <Button variant="secondary" onClick={() => decline.mutate(s.id)}>
              {t('friends.decline')}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => navigate(`/partage/${s.id}`)} data-testid="share-open">
              {t('shares.open')}
            </Button>
            <Button variant="secondary" onClick={() => end.mutate(s.id)}>
              {t('shares.end')}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
