import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  useToast,
} from '../components';
import { ActivityField, BodyFields, GoalField, SexBirthFields } from '../components/profile/ProfileFields';
import { PreviewExplain } from '../components/profile/PreviewExplain';
import { formatNumber } from '../lib/format';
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
  const profile = useProfile();
  if (profile.isPending) return <PageSpinner />;
  return (
    <>
      <PageHeader title="Profil et objectifs" back />
      {profile.isError ? (
        <ErrorState error={profile.error} onRetry={() => void profile.refetch()} />
      ) : (
        <ProfileGoalsForm profile={profile.data} />
      )}
    </>
  );
}

const MODE_OPTIONS: ReadonlyArray<{ value: TargetsMode; label: string }> = [
  { value: 'auto', label: 'Automatiques' },
  { value: 'manual', label: 'Manuels' },
];

const toTargetsDraft = (t: NutritionTargets): TargetsDraft => ({ ...t });

export function ProfileGoalsForm({ profile }: { profile: Profile | null }) {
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
  const setTarget = (k: keyof NutritionTargets, v: number | null) => setTargets((t) => ({ ...t, [k]: v }));

  const onSave = () => {
    const base = draftToInput(draft);
    const tErrors = mode === 'manual' ? validateTargets(targets) : {};
    if (!base || hasErrors(tErrors)) {
      setShowErrors(true);
      toast.show('Certains champs sont incomplets ou invalides.', { variant: 'error' });
      return;
    }
    save.mutate(
      mode === 'manual'
        ? { ...base, targets_mode: 'manual', targets: targets as NutritionTargets }
        : { ...base, targets_mode: 'auto' },
      {
        onSuccess: () => {
          toast.show('Profil et objectifs enregistrés.', { variant: 'success' });
          navigate('/profil');
        },
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  const fieldProps = { draft, errors: draftErrors, onChange, idPrefix: 'profile' };

  return (
    <div className="flex flex-col gap-4">
      <Card title="Vous">
        <SexBirthFields {...fieldProps} />
      </Card>
      <Card title="Gabarit">
        <BodyFields {...fieldProps} />
      </Card>
      <Card title="Activité">
        <ActivityField {...fieldProps} />
      </Card>
      <Card title="Objectif">
        <GoalField {...fieldProps} />
      </Card>

      <Card title="Objectifs nutritionnels">
        <div className="flex flex-col gap-4">
          <SegmentedControl
            ariaLabel="Mode des objectifs"
            kind="radio"
            options={MODE_OPTIONS}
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
              <ErrorState title="Calcul impossible" error={preview.error} onRetry={() => void preview.refetch()} />
            ) : computed ? (
              <>
                <TargetsSummary targets={computed} kcalTestId="profile-targets-kcal" />
                {preview.data && <PreviewExplain preview={preview.data} />}
                {preview.isFetching && (
                  <p className="flex items-center gap-2 text-sm text-muted">
                    <Spinner size={16} /> Recalcul…
                  </p>
                )}
              </>
            ) : (
              <p className="text-sm text-muted">Complétez votre profil pour calculer vos objectifs.</p>
            )
          ) : (
            <ManualTargets targets={targets} computed={computed} errors={targetErrors} onChange={setTarget} onReset={
              computed ? () => setTargets(toTargetsDraft(computed)) : undefined
            } />
          )}
        </div>
      </Card>

      <div
        className="sticky z-10 -mx-4 bg-bg/95 px-4 py-3 backdrop-blur"
        style={{ bottom: 'calc(var(--nav-height) + var(--safe-bottom))' }}
      >
        <Button size="lg" block loading={save.isPending} onClick={onSave} data-testid="profile-save">
          Enregistrer
        </Button>
      </div>
    </div>
  );
}

const MANUAL_FIELDS: ReadonlyArray<{ key: keyof NutritionTargets; label: string; unit: string; color?: string }> = [
  { key: 'kcal', label: 'Calories', unit: 'kcal' },
  { key: 'protein_g', label: 'Protéines', unit: 'g', color: 'text-protein' },
  { key: 'carbs_g', label: 'Glucides', unit: 'g', color: 'text-carbs' },
  { key: 'fat_g', label: 'Lipides', unit: 'g', color: 'text-fat' },
  { key: 'fiber_g', label: 'Fibres', unit: 'g' },
  { key: 'water_ml', label: 'Eau', unit: 'ml', color: 'text-water' },
];

interface ManualTargetsProps {
  targets: TargetsDraft;
  computed: NutritionTargets | null;
  errors: Partial<Record<keyof NutritionTargets, string>>;
  onChange: (k: keyof NutritionTargets, v: number | null) => void;
  onReset?: () => void;
}

export function ManualTargets({ targets, computed, errors, onChange, onReset }: ManualTargetsProps) {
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
        {MANUAL_FIELDS.map((f) => (
          <NumberField
            key={f.key}
            label={
              <span className={f.color}>
                {f.label}
                {pctOf[f.key] !== undefined && (
                  <span className="ml-1 tabular-nums text-muted" data-testid={`manual-pct-${f.key}`}>
                    {pctOf[f.key]}&nbsp;%
                  </span>
                )}
              </span>
            }
            unit={f.unit}
            integer
            decimals={0}
            value={targets[f.key]}
            onChange={(v) => onChange(f.key, v)}
            error={errors[f.key]}
            hint={computed ? `Calculé : ${formatNumber(computed[f.key], 0)} ${f.unit}` : undefined}
            className={f.key === 'kcal' ? 'col-span-2' : undefined}
            data-testid={`manual-${f.key}`}
          />
        ))}
      </div>

      <div className="rounded-xl bg-surface2 p-3" data-testid="manual-split">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">Répartition des calories</p>
        <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-bg" aria-hidden="true">
          <div className="bg-protein" style={{ width: `${Math.min(100, split.protein_pct)}%` }} />
          <div className="bg-carbs" style={{ width: `${Math.min(100, split.carbs_pct)}%` }} />
          <div className="bg-fat" style={{ width: `${Math.min(100, split.fat_pct)}%` }} />
        </div>
        <p className="mt-2 text-sm tabular-nums">
          <span className="text-protein">Protéines {split.protein_pct}&nbsp;%</span> ·{' '}
          <span className="text-carbs">Glucides {split.carbs_pct}&nbsp;%</span> ·{' '}
          <span className="text-fat">Lipides {split.fat_pct}&nbsp;%</span>
        </p>
        <p className="mt-1 text-xs text-muted">
          Macros : {formatNumber(split.macroKcal, 0)}&nbsp;kcal (4&nbsp;kcal/g protéines et glucides, 9&nbsp;kcal/g lipides)
        </p>
        {targets.kcal !== null && Math.abs(split.diff_kcal) > 50 && (
          <p className="mt-1 text-sm text-carbs" role="note" data-testid="manual-diff">
            {split.diff_kcal > 0
              ? `Les macros totalisent ${formatNumber(split.diff_kcal, 0)} kcal de moins que l’objectif.`
              : `Les macros dépassent l’objectif de ${formatNumber(-split.diff_kcal, 0)} kcal.`}
          </p>
        )}
      </div>

      {onReset && (
        <Button variant="secondary" block onClick={onReset}>
          Reprendre les valeurs calculées
        </Button>
      )}
    </div>
  );
}
