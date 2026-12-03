import i18n from '../i18n';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Profile } from '@shared/types';
import { errorMessage } from '../api/client';
import { useHealth, useMe, useProfile } from '../api/hooks';
import { useLogout } from '../api/account';
import { usePushStatus } from '../api/reminders';
import { Button, Card, ErrorState, PageHeader, Spinner, useToast } from '../components';
import { IconBell, IconChevronRight, IconClose, IconHeart, IconInfo, IconJournal, IconPot, IconProfile, IconShield, IconTraining, IconSliders } from '../components/icons';
import { isAdminRole, ROLE_LABELS } from '../lib/audit';
import { dismissThanks, isSupporter, isThanksDismissed, SUPPORT_TEXTS } from '../lib/support';
import { formatCm, formatKcal, formatKg, formatNumber } from '../lib/format';
import { PUSH_STATUS_LABELS } from '../lib/push';
import { ACTIVITY_OPTIONS, formatRate, GOAL_OPTIONS, labelOf, SEX_OPTIONS } from '../lib/profile';

export function ProfilePage() {
  const navigate = useNavigate();
  const toast = useToast();
  const me = useMe();
  const health = useHealth();
  const profile = useProfile();
  const pushStatus = usePushStatus();
  const logout = useLogout();
  const user = me.data?.user;

  const onLogout = () =>
    logout.mutate(undefined, {
      onSuccess: () => navigate('/connexion', { replace: true }),
      onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
    });

  return (
    <>
      <PageHeader title="Profil" />
      <div className="flex flex-col gap-4">
        {user && isSupporter(user) && user.supporter_until && <SupporterThanks until={user.supporter_until} />}
        <Card title="Mon profil">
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
              <p className="text-muted">Votre profil n’est pas encore configuré.</p>
              <Button block onClick={() => navigate('/bienvenue')}>
                Configurer mon profil
              </Button>
            </div>
          )}
        </Card>

        {user && (
          <nav aria-label="Compte" className="overflow-hidden rounded-2xl border border-divider bg-surface">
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
                <RowLink
                  to="/profil/securite"
                  icon={<IconShield size={22} />}
                  label="Sécurité et connexion"
                  testId="profile-security"
                />
              </li>
              {isAdminRole(user.role) && (
                <li>
                  <RowLink to="/admin" icon={<IconShield size={22} />} label="Administration" detail={ROLE_LABELS.admin} testId="admin-link" />
                </li>
              )}
              {user.role === 'superadmin' && (
                <li>
                  <RowLink to="/superadmin" icon={<IconShield size={22} />} label="Super admin" detail="Plateforme" testId="superadmin-link" />
                </li>
              )}
            </ul>
          </nav>
        )}

        <nav aria-label="Réglages" className="overflow-hidden rounded-2xl border border-divider bg-surface">
          <ul className="divide-y divide-divider">
            <li>
              <RowLink to="/profil/objectifs" icon={<IconProfile size={22} />} label="Profil et objectifs" testId="profile-edit" />
            </li>
            <li>
              <RowLink
                to="/profil/preferences"
                icon={<IconSliders size={22} />}
                label={i18n.t('common:nav.preferences')}
                detail={i18n.t('profile:preferences.subtitle')}
                testId="profile-preferences"
              />
            </li>
            <li>
              <RowLink
                to="/profil/notifications"
                icon={<IconBell size={22} />}
                label="Notifications et rappels"
                detail={pushStatus.data ? PUSH_STATUS_LABELS[pushStatus.data] : undefined}
                testId="profile-notifications"
              />
            </li>
            <li>
              <RowLink to="/profil/recettes" icon={<IconJournal size={22} />} label="Mes recettes" testId="profile-recipes" />
            </li>
            <li>
              <RowLink to="/nutrition/batch" icon={<IconPot size={22} />} label="Batch cooking" testId="profile-batch" />
            </li>
            <li>
              <RowLink to="/profil/cuisine" icon={<IconPot size={22} />} label="Ma cuisine" detail="Appareils, rayons" testId="profile-kitchen" />
            </li>
            <li>
              <RowLink to="/profil/materiel" icon={<IconTraining size={22} />} label="Mon matériel" detail="Salles, haltères, barres, machines" testId="profile-gear" />
            </li>
            <li>
              <RowLink to="/profil/favoris" icon={<IconJournal size={22} />} label="Mes repas favoris" testId="profile-favorites" />
            </li>
            <li>
              <RowLink to="/profil/a-propos" icon={<IconInfo size={22} />} label="À propos et sources" testId="profile-about" />
            </li>
          </ul>
        </nav>

        <nav aria-label="Soutenir" className="overflow-hidden rounded-2xl border border-divider bg-surface">
          <RowLink to="/soutenir" icon={<IconHeart size={22} />} label="Soutenir l’app" detail="Dons" testId="support-link" />
        </nav>

        <p className="text-center text-sm text-muted">
          FitWebApp
          {health.data ? (
            <>
              {' '}
              — version <span className="tabular-nums">{health.data.version}</span>
            </>
          ) : null}
        </p>
        <Button variant="danger" block loading={logout.isPending} onClick={onLogout} data-testid="logout">
          Se déconnecter
        </Button>
      </div>
    </>
  );
}

/** Carte de remerciement fermable (jamais de pop-up), réaffichée pour une nouvelle période de soutien. */
function SupporterThanks({ until }: { until: string }) {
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
    <Link to={to} data-testid={testId} className="flex min-h-touch-lg items-center gap-3 px-4 active:bg-surface2">
      <span className="text-accent">{icon}</span>
      <span className="flex-1 font-medium">{label}</span>
      {detail && <span className="text-sm text-muted">{detail}</span>}
      <IconChevronRight size={20} className="text-muted" />
    </Link>
  );
}

function ProfileSummary({ profile: p }: { profile: Profile }) {
  const rows: Array<[string, string]> = [
    ['Sexe', labelOf(SEX_OPTIONS, p.sex)],
    ['Âge', `${p.age} ans`],
    ['Taille', formatCm(p.height_cm, 0)],
    ['Poids', formatKg(p.weight_kg)],
    ['Activité', labelOf(ACTIVITY_OPTIONS, p.activity_level)],
    [
      'Objectif',
      labelOf(GOAL_OPTIONS, p.goal) + (p.goal !== 'maintain' ? ` (${formatRate(p.weekly_rate_kg)})` : ''),
    ],
  ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className={k === 'Objectif' || k === 'Activité' ? 'col-span-2' : undefined}>
            <dt className="text-muted">{k}</dt>
            <dd className="font-medium tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="rounded-xl bg-surface2 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">
          Objectifs {p.targets_mode === 'manual' ? 'manuels' : 'automatiques'}
        </p>
        <p className="mt-1 text-2xl font-bold tabular-nums text-accent" data-testid="profile-kcal">
          {formatKcal(p.targets.kcal)}
        </p>
        <p className="text-sm tabular-nums text-muted">
          <span className="text-protein">P {formatNumber(p.targets.protein_g, 0)} g</span> ·{' '}
          <span className="text-carbs">G {formatNumber(p.targets.carbs_g, 0)} g</span> ·{' '}
          <span className="text-fat">L {formatNumber(p.targets.fat_g, 0)} g</span> ·{' '}
          <span className="text-water">{formatNumber(p.targets.water_ml, 0)} ml</span>
        </p>
      </div>
    </div>
  );
}
