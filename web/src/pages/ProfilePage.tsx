import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Profile } from '@shared/types';
import { errorMessage } from '../api/client';
import { useHealth, useMe, useProfile } from '../api/hooks';
import { useLogout } from '../api/account';
import { usePushStatus } from '../api/reminders';
import { Button, Card, ErrorState, PageHeader, Spinner, useToast, useWideLayout } from '../components';
import { IconBell, IconChevronRight, IconClose, IconFile, IconHeart, IconInfo, IconJournal, IconKey, IconPot, IconPrint, IconProfile, IconShare, IconShield, IconSliders, IconTraining } from '../components/icons';
import { isAdminRole, ROLE_LABELS } from '../lib/audit';
import {
  dismissReminder,
  dismissThanks,
  isReminderDismissed,
  isSupporter,
  isThanksDismissed,
  MY_SUPPORT_TEXTS,
  shouldShowExpiryReminder,
  supportRowDetail,
  SUPPORT_TEXTS,
} from '../lib/support';
import { formatDay } from '../lib/datetime';
import { formatGrams, formatKcal, formatMl, formatQuantity } from '../lib/format';
import { PUSH_STATUS_LABELS } from '../lib/push';
import { ACTIVITY_OPTIONS, formatRate, GOAL_OPTIONS, labelOf, SEX_OPTIONS } from '../lib/profile';

export function ProfilePage() {
  const { t } = useTranslation(['profile', 'common', 'social']);
  const navigate = useNavigate();
  const toast = useToast();
  const me = useMe();
  const health = useHealth();
  const profile = useProfile();
  const pushStatus = usePushStatus();
  const logout = useLogout();
  const user = me.data?.user;
  // Tablette / PC : deux colonnes (profil à gauche, réglages à droite).
  useWideLayout();

  const onLogout = () =>
    logout.mutate(undefined, {
      onSuccess: () => navigate('/connexion', { replace: true }),
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });

  return (
    <>
      <PageHeader title={t('common:nav.profile')} />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
        <div className="flex flex-col gap-4">
          {user && isSupporter(user) && user.supporter_until && (
            <SupporterCard until={user.supporter_until} prompts={me.data?.preferences?.donation_prompts ?? true} />
          )}
          <Card title={t('page.myProfile')}>
            {profile.isPending ? (
              <div className="flex justify-center py-6 text-accent">
                <Spinner />
              </div>
            ) : profile.isError ? (
              <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
            ) : profile.data ? (
              <ProfileSummary profile={profile.data} />
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-muted">{t('page.notConfigured')}</p>
                <Button block onClick={() => navigate('/bienvenue')}>
                  {t('page.configure')}
                </Button>
              </div>
            )}
          </Card>

          {user && (
            <nav aria-label={t('page.accountNav')} className="overflow-hidden rounded-2xl border border-divider bg-surface">
              <ul className="divide-y divide-divider">
                <li>
                  <RowLink
                    to="/profil/compte"
                    icon={<IconProfile size={22} />}
                    label={user.display_name}
                    detail={`@${user.username}`}
                    testId="profile-account"
                  />
                </li>
                <li>
                  <RowLink to="/profil/securite" icon={<IconShield size={22} />} label={t('page.security')} testId="profile-security" />
                </li>
                {isAdminRole(user.role) && (
                  <li>
                    <RowLink
                      to="/admin"
                      icon={<IconShield size={22} />}
                      label={t('common:nav.admin')}
                      detail={ROLE_LABELS.admin}
                      testId="admin-link"
                    />
                  </li>
                )}
                {user.role === 'superadmin' && (
                  <li>
                    <RowLink
                      to="/superadmin"
                      icon={<IconShield size={22} />}
                      label={t('common:nav.superadmin')}
                      detail={t('page.platform')}
                      testId="superadmin-link"
                    />
                  </li>
                )}
              </ul>
            </nav>
          )}

          <nav aria-label={t('social:profile.nav')} className="overflow-hidden rounded-2xl border border-divider bg-surface">
            <ul className="divide-y divide-divider">
              <li>
                <RowLink to="/profil/amis" icon={<IconProfile size={22} />} label={t('social:friends.title')} detail={t('social:profile.friendsDetail')} testId="profile-friends" />
              </li>
              <li>
                <RowLink to="/profil/defis" icon={<IconTraining size={22} />} label={t('social:challenges.title')} testId="profile-challenges" />
              </li>
              <li>
                <RowLink to="/profil/partages" icon={<IconShare size={22} />} label={t('social:shares.title')} detail={t('social:shares.subtitle')} testId="profile-shares" />
              </li>
              <li>
                <RowLink to="/profil/courses" icon={<IconPot size={22} />} label={t('social:shopping.title')} testId="profile-shopping" />
              </li>
              <li>
                <RowLink to="/saisie-vocale" icon={<IconJournal size={22} />} label={t('social:voice.title')} testId="profile-voice" />
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => navigate('/', { state: { tour: 'relaunch' } })}
                  data-testid="profile-tour"
                  className="flex min-h-touch-lg w-full items-center gap-3 px-4 py-2 text-start hover:bg-surface2 active:bg-surface2"
                >
                  <span className="shrink-0 text-accent">
                    <IconInfo size={22} />
                  </span>
                  <span className="min-w-0 flex-1 font-medium">{t('social:tour.relaunchAction')}</span>
                  <IconChevronRight size={20} className="shrink-0 text-muted" />
                </button>
              </li>
            </ul>
          </nav>

          <nav aria-label={t('page.supportNav')} className="overflow-hidden rounded-2xl border border-divider bg-surface">
            <ul className="divide-y divide-divider">
              <li>
                <RowLink to="/soutenir" icon={<IconHeart size={22} />} label={SUPPORT_TEXTS.title} detail={t('page.donations')} testId="support-link" />
              </li>
              {user && (
                <li>
                  <RowLink
                    to="/profil/soutien"
                    icon={<IconHeart size={22} />}
                    label={MY_SUPPORT_TEXTS.title}
                    detail={supportRowDetail(user.supporter_until)}
                    testId="my-support-link"
                  />
                </li>
              )}
            </ul>
          </nav>
        </div>

        <div className="flex flex-col gap-4">
          <nav aria-label={t('page.settingsNav')} className="overflow-hidden rounded-2xl border border-divider bg-surface">
            <ul className="divide-y divide-divider">
              <li>
                <RowLink to="/profil/objectifs" icon={<IconProfile size={22} />} label={t('page.goals')} testId="profile-edit" />
              </li>
              <li>
                <RowLink
                  to="/profil/preferences"
                  icon={<IconSliders size={22} />}
                  label={t('common:nav.preferences')}
                  detail={t('preferences.subtitle')}
                  testId="profile-preferences"
                />
              </li>
              <li>
                <RowLink
                  to="/profil/notifications"
                  icon={<IconBell size={22} />}
                  label={t('page.notifications')}
                  detail={pushStatus.data ? PUSH_STATUS_LABELS[pushStatus.data] : undefined}
                  testId="profile-notifications"
                />
              </li>
              <li>
                <RowLink to="/profil/recettes" icon={<IconJournal size={22} />} label={t('common:nav.recipes')} testId="profile-recipes" />
              </li>
              <li>
                <RowLink to="/nutrition/batch" icon={<IconPot size={22} />} label={t('common:nav.batch')} testId="profile-batch" />
              </li>
              <li>
                <RowLink
                  to="/profil/cuisine"
                  icon={<IconPot size={22} />}
                  label={t('page.kitchen')}
                  detail={t('page.kitchenDetail')}
                  testId="profile-kitchen"
                />
              </li>
              <li>
                <RowLink
                  to="/profil/materiel"
                  icon={<IconTraining size={22} />}
                  label={t('common:nav.gear')}
                  detail={t('page.gearDetail')}
                  testId="profile-gear"
                />
              </li>
              <li>
                <RowLink to="/profil/favoris" icon={<IconJournal size={22} />} label={t('page.favorites')} testId="profile-favorites" />
              </li>
              <li>
                <RowLink to="/profil/memoire-photo" icon={<IconJournal size={22} />} label={t('page.photoMemory')} testId="profile-photo-memory" />
              </li>
              <li>
                <RowLink to="/profil/a-propos" icon={<IconInfo size={22} />} label={t('page.about')} testId="profile-about" />
              </li>
            </ul>
          </nav>

          <nav aria-label={t('page.dataNav')} className="overflow-hidden rounded-2xl border border-divider bg-surface">
            <ul className="divide-y divide-divider">
              <li>
                <RowLink to="/profil/rapport" icon={<IconPrint size={22} />} label={t('page.report')} detail={t('page.reportDetail')} testId="profile-report" />
              </li>
              <li>
                <RowLink to="/profil/donnees" icon={<IconFile size={22} />} label={t('page.data')} detail={t('page.dataDetail')} testId="profile-data" />
              </li>
              <li>
                <RowLink to="/profil/raccourcis" icon={<IconKey size={22} />} label={t('page.shortcuts')} detail={t('page.shortcutsDetail')} testId="profile-shortcuts" />
              </li>
            </ul>
          </nav>

          <p className="text-center text-sm text-muted">
            {health.data ? (
              <>
                {t('page.version')} <span className="tabular-nums">{health.data.version}</span>
              </>
            ) : (
              t('common:appName')
            )}
          </p>
          <Button variant="danger" block loading={logout.isPending} onClick={onLogout} data-testid="logout">
            {t('page.logout')}
          </Button>
        </div>
      </div>
    </>
  );
}

/**
 * Statut actif : rappel discret 14 jours avant la fin (préférence `donation_prompts`, affichée par défaut), sinon
 * carte de remerciement. Les deux sont fermables (jamais de pop-up) et réapparaissent pour une nouvelle période.
 */
function SupporterCard({ until, prompts }: { until: string; prompts: boolean }) {
  return shouldShowExpiryReminder(until, prompts) && !isReminderDismissed(until) ? <ExpiryReminder until={until} /> : <SupporterThanks until={until} />;
}

function ExpiryReminder({ until }: { until: string }) {
  const { t } = useTranslation('profile');
  const [hidden, setHidden] = useState(false);
  if (hidden) return <SupporterThanks until={until} />;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-carbs/40 bg-carbs/10 p-4" data-testid="supporter-reminder">
      <IconHeart className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{t('support.reminder.title')}</p>
        <p className="text-sm">{t('support.reminder.text', { date: formatDay(until) })}</p>
        <Link to="/soutenir" className="mt-2 inline-flex min-h-touch items-center font-semibold text-accent underline" data-testid="supporter-reminder-action">
          {t('support.reminder.action')}
        </Link>
      </div>
      <button
        type="button"
        aria-label={t('support.reminder.close')}
        onClick={() => {
          dismissReminder(until);
          setHidden(true);
        }}
        className="-me-2 -mt-2 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full active:bg-surface2"
        data-testid="supporter-reminder-close"
      >
        <IconClose size={20} />
      </button>
    </div>
  );
}

/** Carte de remerciement fermable (jamais de pop-up), réaffichée pour une nouvelle période de soutien. */
function SupporterThanks({ until }: { until: string }) {
  useTranslation('profile');
  const [hidden, setHidden] = useState(() => isThanksDismissed(until));
  if (hidden) return null;
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-accent/40 bg-accent/10 p-4" data-testid="supporter-thanks">
      <IconHeart className="mt-0.5 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{SUPPORT_TEXTS.profileCardTitle}</p>
        <p className="text-sm">{SUPPORT_TEXTS.profileCardText(until)}</p>
      </div>
      <button
        type="button"
        aria-label={SUPPORT_TEXTS.profileCardClose}
        onClick={() => {
          dismissThanks(until);
          setHidden(true);
        }}
        className="-me-2 -mt-2 flex min-h-touch min-w-touch shrink-0 items-center justify-center rounded-full active:bg-surface2"
        data-testid="supporter-thanks-close"
      >
        <IconClose size={20} />
      </button>
    </div>
  );
}

function RowLink({
  to,
  icon,
  label,
  detail,
  testId,
}: {
  to: string;
  icon: ReactNode;
  label: string;
  detail?: string;
  testId: string;
}) {
  return (
    <Link to={to} data-testid={testId} className="flex min-h-touch-lg items-center gap-3 px-4 py-2 hover:bg-surface2 active:bg-surface2">
      <span className="shrink-0 text-accent">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">{label}</span>
        {detail && <span className="text-sm text-muted">{detail}</span>}
      </span>
      <IconChevronRight size={20} className="shrink-0 text-muted" />
    </Link>
  );
}

function ProfileSummary({ profile: p }: { profile: Profile }) {
  const { t } = useTranslation(['profile', 'common']);
  const rows: Array<{ key: string; label: string; value: string; wide?: boolean }> = [
    { key: 'sex', label: t('fields.sex'), value: labelOf(SEX_OPTIONS, p.sex) },
    { key: 'age', label: t('page.age'), value: t('page.years', { count: p.age }) },
    { key: 'height', label: t('fields.height'), value: formatQuantity('height', p.height_cm, 0) },
    { key: 'weight', label: t('page.weight'), value: formatQuantity('weight', p.weight_kg) },
    { key: 'activity', label: t('page.activity'), value: labelOf(ACTIVITY_OPTIONS, p.activity_level), wide: true },
    {
      key: 'goal',
      label: t('fields.goal'),
      value: labelOf(GOAL_OPTIONS, p.goal) + (p.goal !== 'maintain' ? ` (${formatRate(p.weekly_rate_kg)})` : ''),
      wide: true,
    },
  ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map((r) => (
          <div key={r.key} className={r.wide ? 'col-span-2' : undefined}>
            <dt className="text-muted">{r.label}</dt>
            <dd className="font-medium tabular-nums">{r.value}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-xl bg-surface2 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          {p.targets_mode === 'manual' ? t('page.targetsManual') : t('page.targetsAuto')}
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-accent" data-testid="profile-kcal">
          {formatKcal(p.targets.kcal)}
        </p>
        <p className="flex flex-wrap gap-x-2 text-sm tabular-nums text-muted">
          <span className="text-protein">
            {t('common:macros.proteinLetter')} {formatGrams(p.targets.protein_g, 0)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-carbs">
            {t('common:macros.carbsLetter')} {formatGrams(p.targets.carbs_g, 0)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-fat">
            {t('common:macros.fatLetter')} {formatGrams(p.targets.fat_g, 0)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-water">{formatMl(p.targets.water_ml)}</span>
        </p>
      </div>
    </div>
  );
}
