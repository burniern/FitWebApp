import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { CyclingResponse, CyclingSettings, NutritionTargets, Profile, TargetsMode } from '@shared/types';
import { DEFAULT_CYCLING } from '@shared/cycling';
import { errorMessage } from '../api/client';
import { useCycling, useSaveCycling } from '../api/cycling';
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
  useWideLayout,
} from '../components';
import { MoreOptions } from '../components/food';
import { CyclingFields } from '../components/profile/CyclingFields';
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
  const { t } = useTranslation('today');
  const profile = useProfile();
  const cycling = useCycling();
  useWideLayout();
  if (profile.isPending || cycling.isPending) return <PageSpinner />;
  return (
    <>
      <PageHeader title={t('goals.title')} back />
      {profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        // Réglage « jours d'entraînement » illisible (hors ligne…) : le reste du formulaire reste utilisable.
        <ProfileGoalsForm profile={profile.data} cycling={cycling.data} />
      )}
    </>
  );
}

const MODES: readonly TargetsMode[] = ['auto', 'manual'];

const toTargetsDraft = (t: NutritionTargets): TargetsDraft => ({ ...t });

export function ProfileGoalsForm({ profile, cycling }: { profile: Profile | null; cycling?: CyclingResponse }) {
  const { t } = useTranslation('today');
  const navigate = useNavigate();
  const toast = useToast();
  const save = useSaveProfile();
  const saveCycling = useSaveCycling();
  const [cyclingDraft, setCyclingDraft] = useState<CyclingSettings>(() => cycling?.settings ?? { ...DEFAULT_CYCLING });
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
  const setTarget = (k: keyof NutritionTargets, v: number | null) => setTargets((t) => ({ ...t, [k]: v }));

  const onSave = async () => {
    const base = draftToInput(draft);
    const tErrors = mode === 'manual' ? validateTargets(targets) : {};
    if (!base || hasErrors(tErrors)) {
      setShowErrors(true);
      toast.show(t('goals.invalid'), { variant: 'error' });
      return;
    }
    try {
      await save.mutateAsync(
        mode === 'manual'
          ? { ...base, targets_mode: 'manual', targets: targets as NutritionTargets }
          : { ...base, targets_mode: 'auto' },
      );
    } catch (e) {
      toast.show(errorMessage(e), { variant: 'error' });
      return;
    }
    // Réglage des jours d'entraînement : enregistré seulement s'il a changé.
    if (cycling && JSON.stringify(cyclingDraft) !== JSON.stringify(cycling.settings)) {
      try {
        await saveCycling.mutateAsync(cyclingDraft);
      } catch (e) {
        toast.show(`${t('goals.cycling.saveError')} ${errorMessage(e)}`, { variant: 'error' });
        return;
      }
    }
    toast.show(t('goals.saved'), { variant: 'success' });
    navigate('/profil');
  };

  // Objectifs de base de l'aperçu « jours d'entraînement » : saisis (manuel complet) ou calculés.
  const manualComplete = Object.values(targets).every((v) => v !== null);
  const cyclingBase = mode === 'manual' ? (manualComplete ? (targets as NutritionTargets) : null) : computed;
  const cyclingCard = (
    <Card title={t('goals.cycling.title')}>
      <CyclingFields
        settings={cyclingDraft}
        onChange={(patch) => setCyclingDraft((c) => ({ ...c, ...patch }))}
        base={cyclingBase}
        programDays={cycling?.program_days_per_week ?? null}
      />
    </Card>
  );

  const fieldProps = { draft, errors: draftErrors, onChange, idPrefix: 'profile' };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
      <div className="flex flex-col gap-4">
      <Card title={t('goals.you')}>
        <SexBirthFields {...fieldProps} />
      </Card>
      <Card title={t('goals.body')}>
        <BodyFields {...fieldProps} />
      </Card>
      <Card title={t('goals.activity')}>
        <ActivityField {...fieldProps} />
      </Card>
      <Card title={t('goals.goal')}>
        <GoalField {...fieldProps} />
      </Card>
      </div>

      <div className="flex flex-col gap-4 lg:sticky lg:top-20">
      <Card title={t('goals.targets')}>
        <div className="flex flex-col gap-4">
          <SegmentedControl
            ariaLabel={t('goals.mode')}
            kind="radio"
            options={MODES.map((value) => ({ value, label: t(`goals.modes.${value}`) }))}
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
              <p className="text-sm text-muted">{t('goals.incomplete')}</p>
            )
          ) : (
            <ManualTargets targets={targets} computed={computed} errors={targetErrors} onChange={setTarget} onReset={
              computed ? () => setTargets(toTargetsDraft(computed)) : undefined
            } />
          )}
        </div>
      </Card>

      {cycling && <MoreOptions testId="goals-more">{cyclingCard}</MoreOptions>}

      <div
        className="sticky z-10 -mx-4 bg-bg/95 px-4 py-3 backdrop-blur lg:mx-0 lg:px-0"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom))' }}
      >
        <Button size="lg" block loading={save.isPending || saveCycling.isPending} onClick={() => void onSave()} data-testid="profile-save">
          {t('goals.save')}
        </Button>
      </div>
      </div>
    </div>
  );
}

/** Champs des objectifs manuels : énergie (kcal ou kJ), macros et fibres (g), eau (ml ou fl oz). */
const MANUAL_FIELDS: ReadonlyArray<{ key: keyof NutritionTargets; quantity?: 'energy' | 'volume'; color?: string }> = [
  { key: 'kcal', quantity: 'energy' },
  { key: 'protein_g', color: 'text-protein' },
  { key: 'carbs_g', color: 'text-carbs' },
  { key: 'fat_g', color: 'text-fat' },
  { key: 'fiber_g' },
  { key: 'water_ml', quantity: 'volume', color: 'text-water' },
];

interface ManualTargetsProps {
  targets: TargetsDraft;
  computed: NutritionTargets | null;
  errors: Partial<Record<keyof NutritionTargets, string>>;
  onChange: (k: keyof NutritionTargets, v: number | null) => void;
  onReset?: () => void;
}

export function ManualTargets({ targets, computed, errors, onChange, onReset }: ManualTargetsProps) {
  const { t } = useTranslation(['today', 'common']);
  const g = t('common:units.g');
  const computedText = (f: (typeof MANUAL_FIELDS)[number]) => {
    if (!computed) return undefined;
    const v = computed[f.key];
    const text = f.quantity === 'energy' ? formatKcal(v) : f.quantity === 'volume' ? formatQuantity('volume', v) : `${formatNumber(v, 0)}\u00a0${g}`;
    return t('goals.computed', { value: text });
  };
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
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3">
        {MANUAL_FIELDS.map((f) => {
          const label = (
            <span className={f.color}>
              {t(`goals.fields.${f.key}`)}
              {pctOf[f.key] !== undefined && (
                <span className="ms-1 tabular-nums text-muted" data-testid={`manual-pct-${f.key}`}>
                  {pctOf[f.key]}&nbsp;%
                </span>
              )}
            </span>
          );
          const common = {
            label,
            error: errors[f.key],
            hint: computedText(f),
            className: f.key === 'kcal' ? 'col-span-2' : undefined,
            'data-testid': `manual-${f.key}`,
          };
          return f.quantity ? (
            <UnitInput
              key={f.key}
              quantity={f.quantity}
              decimals={0}
              value={targets[f.key]}
              onChange={(v) => onChange(f.key, v === null ? null : Math.round(v))}
              {...common}
            />
          ) : (
            <NumberField key={f.key} unit={g} integer decimals={0} value={targets[f.key]} onChange={(v) => onChange(f.key, v)} {...common} />
          );
        })}
      </div>

      <div className="rounded-xl bg-surface2 p-3" data-testid="manual-split">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('goals.split')}</p>
        <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-bg" aria-hidden="true">
          <div className="bg-protein" style={{ width: `${Math.min(100, split.protein_pct)}%` }} />
          <div className="bg-carbs" style={{ width: `${Math.min(100, split.carbs_pct)}%` }} />
          <div className="bg-fat" style={{ width: `${Math.min(100, split.fat_pct)}%` }} />
        </div>
        <p className="mt-2 text-sm tabular-nums">
          <span className="text-protein">{t('goals.pct', { name: t('common:macros.protein'), pct: split.protein_pct })}</span> ·{' '}
          <span className="text-carbs">{t('goals.pct', { name: t('common:macros.carbs'), pct: split.carbs_pct })}</span> ·{' '}
          <span className="text-fat">{t('goals.pct', { name: t('common:macros.fat'), pct: split.fat_pct })}</span>
        </p>
        <p className="mt-1 text-xs text-muted">
          {t('goals.macroEnergy', { energy: formatKcal(split.macroKcal), perGramCarbs: formatKcal(4), perGramFat: formatKcal(9) })}
        </p>
        {targets.kcal !== null && Math.abs(split.diff_kcal) > 50 && (
          <p className="mt-1 text-sm text-carbs" role="note" data-testid="manual-diff">
            {split.diff_kcal > 0
              ? t('goals.macrosUnder', { energy: formatKcal(split.diff_kcal) })
              : t('goals.macrosOver', { energy: formatKcal(-split.diff_kcal) })}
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
