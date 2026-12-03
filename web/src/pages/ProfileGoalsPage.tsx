import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { NutritionTargets, Profile, TargetsMode } from '@shared/types';
import { errorMessage } from '../api/client';
import { useProfile, useProfilePreview, useSaveProfile, type ProfilePreviewInput } from '../api/hooks';
import {
  Button,
  Card,
  ErrorState,
  NumberField,
  PageHeader,
  PageSpinner,
  SegmentedControl,
  Spinner,
  TargetsSummary,
  UnitInput,
  useToast,
} from '../components';
import { ActivityField, BodyFields, GoalField, SexBirthFields } from '../components/profile/ProfileFields';
import { PreviewExplain } from '../components/profile/PreviewExplain';
import { formatKcal, formatNumber, formatQuantity } from '../lib/format';
import {
  draftToInput,
  hasErrors,
  macroSplit,
  profileToDraft,
  validateDraft,
  validateTargets,
  type ProfileDraft,
  type TargetsDraft,
} from '../lib/profile';
import { useDebouncedValue } from '../lib/useDebouncedValue';

/** Écran « Profil et objectifs » : modification du profil et objectifs automatiques ou manuels. */
export function ProfileGoalsPage() {
  const { t } = useTranslation('profile');
  const profile = useProfile();
  if (profile.isPending) return <PageSpinner />;
  return (
    <>
      <PageHeader title={t('page.goals')} back />
      {profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <ProfileGoalsForm profile={profile.data} />
      )}
    </>
  );
}

const toTargetsDraft = (t: NutritionTargets): TargetsDraft => ({ ...t });

export function ProfileGoalsForm({ profile }: { profile: Profile | null }) {
  const { t } = useTranslation(['profile', 'common']);
  const modeOptions: ReadonlyArray<{ value: TargetsMode; label: string }> = [
    { value: 'auto', label: t('goals.modeAuto') },
    { value: 'manual', label: t('goals.modeManual') },
  ];
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSaveProfile();
  const [draft, setDraft] = useState<ProfileDraft>(() =>
    profile
      ? profileToDraft(profile)
      : { sex: null, birth_date: '', height_cm: null, weight_kg: null, activity_level: null, goal: null, weekly_rate_kg: 0 },
  );
  const [mode, setMode] = useState<TargetsMode>(profile?.targets_mode ?? 'auto');
  const [targets, setTargets] = useState<TargetsDraft>(() =>
    profile
      ? toTargetsDraft(profile.targets)
      : { kcal: null, protein_g: null, carbs_g: null, fat_g: null, fiber_g: null, water_ml: null },
  );
  const [showErrors, setShowErrors] = useState(false);

  // Recalcul en direct (avec un petit délai pour ne pas appeler l'API à chaque frappe).
  const inputKey = useDebouncedValue(JSON.stringify(draftToInput(draft)), 350);
  const input = useMemo(() => JSON.parse(inputKey) as ProfilePreviewInput | null, [inputKey]);
  const preview = useProfilePreview(input);
  const computed = preview.data?.targets ?? profile?.computed_targets ?? null;

  const draftErrors = showErrors ? validateDraft(draft) : {};
  const targetErrors = showErrors && mode === 'manual' ? validateTargets(targets) : {};
  const onChange = (patch: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...patch }));
  const setTarget = (k: keyof NutritionTargets, v: number | null) => setTargets((x) => ({ ...x, [k]: v }));

  const onSave = () => {
    const base = draftToInput(draft);
    const tErrors = mode === 'manual' ? validateTargets(targets) : {};
    if (!base || hasErrors(tErrors)) {
      setShowErrors(true);
      toast.show(t('goals.invalid'), { variant: 'error' });
      return;
    }
    save.mutate(
      mode === 'manual'
        ? { ...base, targets_mode: 'manual', targets: targets as NutritionTargets }
        : { ...base, targets_mode: 'auto' },
      {
        onSuccess: () => {
          toast.show(t('goals.saved'), { variant: 'success' });
          navigate('/profil');
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  const fieldProps = { draft, errors: draftErrors, onChange, idPrefix: 'profile' };

  return (
    <div className="flex flex-col gap-4">
      <Card title={t('goals.you')}>
        <SexBirthFields {...fieldProps} />
      </Card>
      <Card title={t('goals.body')}>
        <BodyFields {...fieldProps} />
      </Card>
      <Card title={t('page.activity')}>
        <ActivityField {...fieldProps} />
      </Card>
      <Card title={t('fields.goal')}>
        <GoalField {...fieldProps} />
      </Card>

      <Card title={t('goals.targets')}>
        <div className="flex flex-col gap-4">
          <SegmentedControl
            ariaLabel={t('goals.mode')}
            kind="radio"
            options={modeOptions}
            value={mode}
            onChange={(m) => {
              setMode(m);
              // Passage en manuel sans valeurs : partir des valeurs calculées.
              if (m === 'manual' && targets.kcal === null && computed) setTargets(toTargetsDraft(computed));
            }}
            testIdPrefix="targets-mode"
          />
          {mode === 'auto' ? (
            preview.isError && !computed ? (
              <ErrorState title={t('goals.previewError')} error={preview.error} onRetry={() => void preview.refetch()} />
            ) : computed ? (
              <>
                <TargetsSummary targets={computed} kcalTestId="profile-targets-kcal" />
                {preview.data && <PreviewExplain preview={preview.data} />}
                {preview.isFetching && (
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <Spinner size={16} /> {t('goals.recomputing')}
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted">{t('goals.completeProfile')}</p>
            )
          ) : (
            <ManualTargets
              targets={targets}
              computed={computed}
              errors={targetErrors}
              onChange={setTarget}
              onReset={computed ? () => setTargets(toTargetsDraft(computed)) : undefined}
            />
          )}
        </div>
      </Card>

      <div
        className="sticky z-10 -mx-4 bg-bg/95 px-4 py-3 backdrop-blur sm:mx-0 sm:px-0"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom))' }}
      >
        <Button size="lg" block loading={save.isPending} onClick={onSave} data-testid="profile-save">
          {t('common:actions.save')}
        </Button>
      </div>
    </div>
  );
}

type ManualKey = keyof NutritionTargets;
type ManualLabel = 'protein' | 'carbs' | 'fat' | 'fiber' | 'water';

/** Champs des objectifs manuels : énergie et eau dans l'unité de l'utilisateur, macros en grammes. */
const MANUAL_FIELDS: ReadonlyArray<{ key: ManualKey; label: ManualLabel | 'energy'; color?: string }> = [
  { key: 'kcal', label: 'energy' },
  { key: 'protein_g', label: 'protein', color: 'text-protein' },
  { key: 'carbs_g', label: 'carbs', color: 'text-carbs' },
  { key: 'fat_g', label: 'fat', color: 'text-fat' },
  { key: 'fiber_g', label: 'fiber' },
  { key: 'water_ml', label: 'water', color: 'text-water' },
];

interface ManualTargetsProps {
  targets: TargetsDraft;
  computed: NutritionTargets | null;
  errors: Partial<Record<keyof NutritionTargets, string>>;
  onChange: (k: keyof NutritionTargets, v: number | null) => void;
  onReset?: () => void;
}

function formatTarget(key: ManualKey, v: number): string {
  if (key === 'kcal') return formatKcal(v);
  if (key === 'water_ml') return formatQuantity('volume', v);
  return `${formatNumber(v, 0)} g`;
}

export function ManualTargets({ targets, computed, errors, onChange, onReset }: ManualTargetsProps) {
  const { t } = useTranslation(['profile', 'common']);
  const split = macroSplit({
    kcal: targets.kcal ?? 0,
    protein_g: targets.protein_g ?? 0,
    carbs_g: targets.carbs_g ?? 0,
    fat_g: targets.fat_g ?? 0,
  });
  const pctOf: Partial<Record<keyof NutritionTargets, number>> = {
    protein_g: split.protein_pct,
    carbs_g: split.carbs_pct,
    fat_g: split.fat_pct,
  };
  const pct = (n: number) => `${formatNumber(n, 0)} %`;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2">
        {MANUAL_FIELDS.map((f) => {
          const label = (
            <span className={f.color}>
              {f.label === 'energy' ? t('goals.energy') : t(`common:macros.${f.label}`)}
              {pctOf[f.key] !== undefined && (
                <span className="ms-1 tabular-nums text-muted" data-testid={`manual-pct-${f.key}`}>
                  {pct(pctOf[f.key] ?? 0)}
                </span>
              )}
            </span>
          );
          const shared = {
            label,
            value: targets[f.key],
            onChange: (v: number | null) => onChange(f.key, v === null ? null : Math.round(v)),
            error: errors[f.key],
            hint: computed ? t('goals.computed', { value: formatTarget(f.key, computed[f.key]) }) : undefined,
            className: f.key === 'kcal' ? 'min-[360px]:col-span-2' : undefined,
            'data-testid': `manual-${f.key}`,
          };
          if (f.key === 'kcal') return <UnitInput key={f.key} quantity="energy" integer decimals={0} {...shared} />;
          if (f.key === 'water_ml') return <UnitInput key={f.key} quantity="volume" {...shared} />;
          return <NumberField key={f.key} unit={t('common:units.g')} integer decimals={0} {...shared} />;
        })}
      </div>

      <div className="rounded-xl bg-surface2 p-3" data-testid="manual-split">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('goals.split')}</p>
        <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-bg" aria-hidden="true">
          <div className="bg-protein" style={{ width: `${Math.min(100, split.protein_pct)}%` }} />
          <div className="bg-carbs" style={{ width: `${Math.min(100, split.carbs_pct)}%` }} />
          <div className="bg-fat" style={{ width: `${Math.min(100, split.fat_pct)}%` }} />
        </div>
        <p className="mt-2 flex flex-wrap gap-x-2 text-sm tabular-nums">
          <span className="text-protein">
            {t('common:macros.protein')} {pct(split.protein_pct)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-carbs">
            {t('common:macros.carbs')} {pct(split.carbs_pct)}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-fat">
            {t('common:macros.fat')} {pct(split.fat_pct)}
          </span>
        </p>
        <p className="mt-1 text-xs text-muted">{t('goals.macroEnergy', { value: formatKcal(split.macroKcal) })}</p>
        {targets.kcal !== null && Math.abs(split.diff_kcal) > 50 && (
          <p className="mt-1 text-sm text-carbs" role="note" data-testid="manual-diff">
            {split.diff_kcal > 0
              ? t('goals.macrosBelow', { value: formatKcal(split.diff_kcal) })
              : t('goals.macrosAbove', { value: formatKcal(-split.diff_kcal) })}
          </p>
        )}
      </div>

      {onReset && (
        <Button variant="secondary" block onClick={onReset}>
          {t('goals.reset')}
        </Button>
      )}
    </div>
  );
}
