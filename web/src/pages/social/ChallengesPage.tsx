import { useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CHALLENGE_MAX_DAYS, CHALLENGE_METRICS, CHALLENGE_TITLE_MAX, challengePeriodProblem } from '@shared/social';
import type { ChallengeMetric, ChallengeSummary } from '@shared/types';
import { errorMessage, isApiError } from '../../api/client';
import {
  useChallenge,
  useChallenges,
  useCreateChallenge,
  useDeleteChallenge,
  useFriends,
  useGroups,
  useJoinChallenge,
  useLeaveChallenge,
} from '../../api/social';
import { Button, Card, ConfirmSheet, EmptyState, ErrorState, Input, PageHeader, SegmentedControl, useWideLayout } from '../../components';
import { IconCheck, IconPlus, IconTraining } from '../../components/icons';
import { formatDay } from '../../lib/datetime';
import { addDaysISO, formatNumber, todayISO } from '../../lib/format';
import { SwitchRow } from './FriendsPage';
import { CheckRow, LinkRow, ListCard, Loading, Pill, Row, useRun } from './ui';

/** Valeur d'un défi dans son unité : « 3 séances », « 45 min de cardio », « 5 jours ». */
export function useChallengeValue() {
  const { t } = useTranslation('social');
  return (metric: ChallengeMetric, value: number) => t(`challenges.value.${metric}`, { count: value, value: formatNumber(value, 0) });
}

function period(c: Pick<ChallengeSummary, 'start_date' | 'end_date'>): string {
  return `${formatDay(c.start_date)} – ${formatDay(c.end_date)}`;
}

/** Défis : invitations, en cours, terminés. */
export function ChallengesPage() {
  const { t } = useTranslation('social');
  const list = useChallenges();
  const join = useJoinChallenge();
  const run = useRun();
  const navigate = useNavigate();
  const value = useChallengeValue();
  useWideLayout();
  const items = list.data ?? [];
  const invited = items.filter((c) => c.my_state === 'invited' && c.status !== 'finished');
  const mine = items.filter((c) => c.my_state === 'joined');
  return (
    <>
      <PageHeader
        title={t('challenges.title')}
        subtitle={t('challenges.subtitle')}
        back
        action={
          <Button size="icon" variant="ghost" aria-label={t('challenges.create')} onClick={() => navigate('/profil/defis/nouveau')} data-testid="challenge-new">
            <IconPlus />
          </Button>
        }
      />
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <div className="flex flex-col gap-4 pb-6">
          {invited.length > 0 && (
            <ListCard title={t('challenges.invitations')} testId="challenge-invitations">
              {invited.map((c) => (
                <Row
                  key={c.id}
                  title={c.title}
                  detail={`${t(`challenges.metric.${c.metric}`)} · ${period(c)}`}
                  actions={
                    <Button onClick={() => run(join, c.id, t('challenges.joined'))} data-testid="challenge-join">
                      {t('challenges.join')}
                    </Button>
                  }
                />
              ))}
            </ListCard>
          )}
          <ListCard title={t('challenges.mine')} empty={t('challenges.none')} testId="challenge-list">
            {mine.map((c) => (
              <LinkRow
                key={c.id}
                to={`/profil/defis/${c.id}`}
                title={c.title}
                detail={`${t(`challenges.status.${c.status}`)} · ${value(c.metric, c.my_value)}`}
                icon={<IconTraining size={22} />}
                testId={`challenge-${c.title}`}
              />
            ))}
          </ListCard>
          <Button block icon={<IconPlus size={20} />} onClick={() => navigate('/profil/defis/nouveau')}>
            {t('challenges.create')}
          </Button>
          <p className="text-sm text-muted">{t('challenges.privacy')}</p>
        </div>
      )}
    </>
  );
}

/** Nouveau défi : entre amis ou dans un groupe ; mesure d'activité (jamais le poids), période, classement facultatif. */
export function ChallengeNewPage() {
  const { t } = useTranslation('social');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const groups = useGroups();
  const friends = useFriends();
  const create = useCreateChallenge();
  const today = todayISO();
  const initialGroup = Number(params.get('groupe')) || null;
  const [title, setTitle] = useState('');
  const [metric, setMetric] = useState<ChallengeMetric>('workouts');
  const [target, setTarget] = useState('');
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(addDaysISO(today, 27));
  const [leaderboard, setLeaderboard] = useState(true);
  const [mode, setMode] = useState<'group' | 'friends'>(initialGroup ? 'group' : 'friends');
  const [groupId, setGroupId] = useState<number | null>(initialGroup);
  const [picked, setPicked] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  const periodProblem = challengePeriodProblem(start, end, today);
  const targetNum = target.trim() === '' ? null : Number(target);
  const valid =
    title.trim().length > 0 &&
    !periodProblem &&
    (targetNum === null || (Number.isInteger(targetNum) && targetNum > 0)) &&
    (mode === 'group' ? groupId !== null : picked.length > 0);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setError(null);
    create.mutate(
      {
        title: title.trim(),
        metric,
        target: targetNum,
        start_date: start,
        end_date: end,
        leaderboard,
        ...(mode === 'group' ? { group_id: groupId } : { friends: picked }),
      },
      { onSuccess: (c) => navigate(`/profil/defis/${c.id}`, { replace: true }), onError: (err) => setError(errorMessage(err)) },
    );
  };

  return (
    <>
      <PageHeader title={t('challenges.create')} back />
      <form onSubmit={submit} className="flex flex-col gap-4 pb-6" noValidate>
        <Card>
          <div className="flex flex-col gap-4">
            <Input label={t('challenges.form.title')} value={title} maxLength={CHALLENGE_TITLE_MAX} onChange={(e) => setTitle(e.target.value)} data-testid="challenge-title" />
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 text-sm font-medium text-muted">{t('challenges.form.metric')}</legend>
              {CHALLENGE_METRICS.map((m) => (
                <label key={m} className="flex min-h-touch cursor-pointer items-center gap-3 px-1">
                  <input type="radio" name="metric" className="h-6 w-6 accent-accent" checked={metric === m} onChange={() => setMetric(m)} data-testid={`challenge-metric-${m}`} />
                  <span>{t(`challenges.metric.${m}`)}</span>
                </label>
              ))}
            </fieldset>
            <Input
              label={t('challenges.form.target')}
              hint={t('challenges.form.targetHint')}
              inputMode="numeric"
              value={target}
              onChange={(e) => setTarget(e.target.value.replace(/[^\d]/g, ''))}
              data-testid="challenge-target"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input type="date" label={t('challenges.form.start')} value={start} onChange={(e) => setStart(e.target.value)} data-testid="challenge-start" />
              <Input type="date" label={t('challenges.form.end')} value={end} onChange={(e) => setEnd(e.target.value)} data-testid="challenge-end" />
            </div>
            {periodProblem && (
              <p role="alert" className="text-danger">
                {t(`challenges.form.period.${periodProblem}`, { max: CHALLENGE_MAX_DAYS })}
              </p>
            )}
            <SwitchRow
              label={t('challenges.form.leaderboard')}
              detail={t('challenges.form.leaderboardHint')}
              checked={leaderboard}
              onChange={setLeaderboard}
              testId="challenge-leaderboard"
            />
          </div>
        </Card>
        <Card title={t('challenges.form.who')}>
          <SegmentedControl
            ariaLabel={t('challenges.form.who')}
            options={[
              { value: 'friends', label: t('challenges.form.withFriends') },
              { value: 'group', label: t('challenges.form.withGroup') },
            ]}
            value={mode}
            onChange={setMode}
            kind="radio"
            testIdPrefix="challenge-mode"
          />
          <div className="mt-3 flex flex-col gap-1">
            {mode === 'group' ? (
              (groups.data ?? []).length === 0 ? (
                <p className="text-muted">{t('groups.none')}</p>
              ) : (
                groups.data?.map((g) => (
                  <label key={g.id} className="flex min-h-touch cursor-pointer items-center gap-3 px-1">
                    <input type="radio" name="group" className="h-6 w-6 accent-accent" checked={groupId === g.id} onChange={() => setGroupId(g.id)} data-testid={`challenge-group-${g.name}`} />
                    <span>{g.name}</span>
                  </label>
                ))
              )
            ) : (friends.data?.friends ?? []).length === 0 ? (
              <p className="text-muted">{t('friends.none')}</p>
            ) : (
              friends.data?.friends.map((f) => (
                <CheckRow
                  key={f.public_id}
                  label={f.pseudo}
                  checked={picked.includes(f.public_id)}
                  onChange={(v) => setPicked((p) => (v ? [...p, f.public_id] : p.filter((x) => x !== f.public_id)))}
                  testId={`challenge-friend-${f.pseudo}`}
                />
              ))
            )}
          </div>
        </Card>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <p className="text-sm text-muted">{t('challenges.privacy')}</p>
        <Button type="submit" size="lg" disabled={!valid} loading={create.isPending} data-testid="challenge-create">
          {t('challenges.createAction')}
        </Button>
      </form>
    </>
  );
}

/** Détail d'un défi : ma valeur ; classement seulement s'il est activé (sinon aucune valeur d'autrui). */
export function ChallengePage() {
  const { t } = useTranslation('social');
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const challenge = useChallenge(id);
  const join = useJoinChallenge();
  const leave = useLeaveChallenge();
  const del = useDeleteChallenge();
  const run = useRun();
  const value = useChallengeValue();
  const [confirm, setConfirm] = useState<'leave' | 'delete' | null>(null);

  if (challenge.isPending) return <Loading />;
  if (challenge.isError) {
    return (
      <>
        <PageHeader title={t('challenges.title')} back />
        {isApiError(challenge.error) && challenge.error.status === 404 ? (
          <EmptyState title={t('challenges.notFound')} />
        ) : (
          <ErrorState error={challenge.error} onRetry={() => void challenge.refetch()} />
        )}
      </>
    );
  }
  const c = challenge.data;
  const back = () => navigate('/profil/defis', { replace: true });
  const progress = c.target ? Math.min(1, c.my_value / c.target) : null;
  return (
    <>
      <PageHeader title={c.title} subtitle={[c.group_name, period(c)].filter(Boolean).join(' · ')} back />
      <div className="flex flex-col gap-4 pb-6">
        <Card>
          <p className="text-sm text-muted">{t(`challenges.metric.${c.metric}`)}</p>
          <p className="mt-1 text-3xl font-bold tabular-nums" data-testid="challenge-my-value">
            {value(c.metric, c.my_value)}
          </p>
          {c.target !== null && (
            <>
              <p className="mt-1 text-muted">{t('challenges.target', { value: value(c.metric, c.target) })}</p>
              <div
                className="mt-2 h-3 overflow-hidden rounded-full bg-surface2"
                role="progressbar"
                aria-label={t('challenges.progress')}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round((progress ?? 0) * 100)}
              >
                <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
              </div>
            </>
          )}
          <p className="mt-3">
            <Pill tone={c.status === 'running' ? 'accent' : 'muted'}>{t(`challenges.status.${c.status}`)}</Pill>
          </p>
          {c.my_state === 'invited' && c.status !== 'finished' && (
            <Button className="mt-3" block onClick={() => run(join, c.id, t('challenges.joined'))} data-testid="challenge-join">
              {t('challenges.join')}
            </Button>
          )}
        </Card>
        <ListCard title={c.leaderboard ? t('challenges.leaderboard') : t('challenges.participants')} testId="challenge-participants">
          {c.participants.map((p) => (
            <Row
              key={p.public_id}
              title={
                <span className="flex items-center gap-2">
                  {p.rank !== null && <span className="tabular-nums text-muted">{t('challenges.rank', { rank: p.rank })}</span>}
                  {p.is_me ? t('groups.me', { pseudo: p.pseudo }) : p.pseudo}
                  {p.reached_target && (
                    <>
                      <IconCheck size={18} className="text-accent" />
                      <span className="sr-only">{t('challenges.reached')}</span>
                    </>
                  )}
                </span>
              }
              detail={p.value !== null ? value(c.metric, p.value) : undefined}
            />
          ))}
        </ListCard>
        {!c.leaderboard && <p className="text-sm text-muted">{t('challenges.noLeaderboard')}</p>}
        {c.total !== null && <p className="text-muted">{t('challenges.total', { value: value(c.metric, c.total) })}</p>}
        {c.invited_count > 0 && <p className="text-sm text-muted">{t('challenges.invitedCount', { count: c.invited_count })}</p>}
        <div className="flex flex-col gap-3 sm:flex-row">
          {!c.is_owner && c.my_state === 'joined' && (
            <Button variant="secondary" block onClick={() => setConfirm('leave')}>
              {t('challenges.leave')}
            </Button>
          )}
          {c.is_owner && (
            <Button variant="danger" block onClick={() => setConfirm('delete')} data-testid="challenge-delete">
              {t('challenges.delete')}
            </Button>
          )}
        </div>
      </div>
      <ConfirmSheet
        open={confirm === 'leave'}
        title={t('challenges.leaveTitle')}
        confirmLabel={t('challenges.leave')}
        loading={leave.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(leave, c.id, undefined, back)}
      />
      <ConfirmSheet
        open={confirm === 'delete'}
        title={t('challenges.deleteTitle')}
        loading={del.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => run(del, c.id, undefined, back)}
      />
    </>
  );
}
