import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MealSlotPreference, UserPreferences } from '@shared/types';
import { errorMessage } from '../api/client';
import { useSavePreferences } from '../api/preferences';
import { Button, Card, Input, NumberField, PageHeader, SegmentedControl, Switch, useToast, useWideLayout } from '../components';
import { IconPlus, IconTrash } from '../components/icons';
import { WellbeingPreferences } from '../components/health/WellbeingPreferences';
import { EssentialDisplayFields, SELECT_CLASS } from '../components/profile/DisplayPreferences';
import { getFormatLocale } from '../lib/format';
import { defaultMealLabel } from '../lib/meals';
import { detectTimeZone, MAX_MEALS, MEAL_LABEL_MAX, nextCustomMealKey, usePreferences } from '../lib/preferences';

/** Pays proposés en premier (francophonie, voisins, anglophones) ; le pays courant est ajouté s'il manque. */
const REGIONS = ['CH', 'FR', 'BE', 'LU', 'MC', 'CA', 'DE', 'AT', 'LI', 'IT', 'ES', 'PT', 'NL', 'GB', 'IE', 'US'];

function regionName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

function timeZones(current: string): string[] {
  let list: string[] = [];
  try {
    list = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  } catch {
    list = [];
  }
  return list.includes(current) ? list : [current, ...list];
}

/** /profil/preferences : langue, pays, fuseau, unités, thème, confort, repas, bien-être, cartes de remerciement. */

export function PreferencesPage() {
  const { t, i18n } = useTranslation(['profile', 'common', 'social']);
  const prefs = usePreferences();
  const save = useSavePreferences();
  const toast = useToast();
  // PC : deux colonnes de cartes.
  useWideLayout();

  // Application immédiate (magasin local) puis enregistrement ; en cas d'échec (hors ligne…), retour à l'état précédent.
  const update = (patch: Partial<UserPreferences>) => {
    save.mutate(patch, {
      onError: (e) => toast.show(t('preferences.notSaved', { error: errorMessage(e) }), { variant: 'error' }),
    });
  };

  const locale = getFormatLocale();
  const regions = useMemo(() => {
    const codes = REGIONS.includes(prefs.region) ? REGIONS : [prefs.region, ...REGIONS];
    return codes.map((code) => ({ code, name: regionName(code, locale) })).sort((a, b) => a.name.localeCompare(b.name, locale));
    // `i18n.language` : noms des pays dans la nouvelle langue.
  }, [prefs.region, locale, i18n.language]);
  const zones = useMemo(() => timeZones(prefs.timezone), [prefs.timezone]);
  const deviceTz = detectTimeZone();

  return (
    <>
      <PageHeader title={t('preferences.title')} subtitle={t('preferences.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start" data-testid="preferences-page">
        <div className="flex flex-col gap-4">
          <Card title={t('preferences.sections.display')}>
            <EssentialDisplayFields prefs={prefs} onChange={update} />
            <p className="mt-3 text-sm text-muted">{t('preferences.languageHint')}</p>
          </Card>

          <Card title={t('preferences.sections.language')}>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pref-region" className="text-sm font-medium text-muted">
                  {t('preferences.region')}
                </label>
                <select
                  id="pref-region"
                  className={SELECT_CLASS}
                  value={prefs.region}
                  onChange={(e) => update({ region: e.target.value })}
                  data-testid="pref-region"
                >
                  {regions.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <p className="text-sm text-muted">{t('preferences.regionHint')}</p>
              </div>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="pref-timezone" className="text-sm font-medium text-muted">
                  {t('preferences.timezone')}
                </label>
                <select
                  id="pref-timezone"
                  className={SELECT_CLASS}
                  value={prefs.timezone}
                  onChange={(e) => update({ timezone: e.target.value })}
                  data-testid="pref-timezone"
                >
                  {zones.map((z) => (
                    <option key={z} value={z}>
                      {z.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
                {deviceTz !== prefs.timezone && (
                  <Button
                    variant="ghost"
                    className="self-start text-accent"
                    onClick={() => update({ timezone: deviceTz })}
                    data-testid="pref-timezone-device"
                  >
                    {t('preferences.useDeviceTimezone', { tz: deviceTz.replace(/_/g, ' ') })}
                  </Button>
                )}
              </div>
            </div>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card title={t('preferences.sections.units')}>
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted">{t('preferences.units')}</p>
                <SegmentedControl
                  kind="radio"
                  ariaLabel={t('preferences.units')}
                  value={prefs.unit_system}
                  onChange={(unit_system) => update({ unit_system })}
                  testIdPrefix="pref-units"
                  options={[
                    { value: 'metric', label: t('preferences.metric') },
                    { value: 'imperial', label: t('preferences.imperial') },
                  ]}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <p className="text-sm font-medium text-muted">{t('preferences.energy')}</p>
                <SegmentedControl
                  kind="radio"
                  ariaLabel={t('preferences.energy')}
                  value={prefs.energy_unit}
                  onChange={(energy_unit) => update({ energy_unit })}
                  testIdPrefix="pref-energy"
                  options={[
                    { value: 'kcal', label: t('preferences.kcal') },
                    { value: 'kj', label: t('preferences.kj') },
                  ]}
                />
              </div>
            </div>
          </Card>

          <MealsEditor prefs={prefs} />

          <WellbeingPreferences />

          <Card title={t('preferences.sections.other')}>
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold">{t('preferences.donation')}</p>
                <p className="text-sm text-muted">{t('preferences.donationHint')}</p>
              </div>
              <Switch
                checked={prefs.donation_prompts}
                onChange={(donation_prompts) => update({ donation_prompts })}
                label={t('preferences.donation')}
                data-testid="pref-donation"
              />
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-divider pt-4">
              <div className="min-w-0">
                <p className="font-semibold">{t('preferences.fasting')}</p>
                <p className="text-sm text-muted">{t('preferences.fastingHint')}</p>
              </div>
              <Switch
                checked={prefs.fasting}
                onChange={(fasting) => update({ fasting })}
                label={t('preferences.fasting')}
                data-testid="pref-fasting"
              />
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-divider pt-4">
              <div className="min-w-0">
                <p className="font-semibold">{t('preferences.activityToTarget')}</p>
                <p className="text-sm text-muted">{t('preferences.activityToTargetHint')}</p>
              </div>
              <Switch
                checked={prefs.activity_to_target}
                onChange={(activity_to_target) => update({ activity_to_target })}
                label={t('preferences.activityToTarget')}
                data-testid="pref-activity-to-target"
              />
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-divider pt-4">
              <div className="min-w-0">
                <p className="font-semibold">{t('social:prefs.badges')}</p>
                <p className="text-sm text-muted">{t('social:prefs.badgesHint')}</p>
              </div>
              <Switch checked={prefs.badges} onChange={(badges) => update({ badges })} label={t('social:prefs.badges')} data-testid="pref-badges" />
            </div>
            <div className="mt-4 flex items-center justify-between gap-3 border-t border-divider pt-4">
              <div className="min-w-0">
                <p className="font-semibold">{t('social:prefs.voice')}</p>
                <p className="text-sm text-muted">{t('social:prefs.voiceHint')}</p>
              </div>
              <Switch
                checked={prefs.voice_input}
                onChange={(voice_input) => update({ voice_input })}
                label={t('social:prefs.voice')}
                data-testid="pref-voice"
              />
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}

interface MealDraft {
  key: MealSlotPreference['key'];
  label: string;
  enabled: boolean;
  pct: number | null;
}

const toDraft = (meals: MealSlotPreference[]): MealDraft[] =>
  meals.map((m) => ({ key: m.key, label: m.label ?? '', enabled: m.enabled, pct: Math.round(m.share * 1000) / 10 }));

/** Repas : renommer, activer, ajouter une prise, parts de l'objectif en %. Enregistrement explicite. */
function MealsEditor({ prefs }: { prefs: UserPreferences }) {
  const { t } = useTranslation(['profile', 'common']);
  const toast = useToast();
  const save = useSavePreferences();
  const [draft, setDraft] = useState<MealDraft[]>(() => toDraft(prefs.meals));
  const [error, setError] = useState<string | null>(null);
  const serverMeals = JSON.stringify(prefs.meals);
  useEffect(() => setDraft(toDraft(JSON.parse(serverMeals) as MealSlotPreference[])), [serverMeals]);

  const total = draft.reduce((s, m) => s + (m.enabled ? (m.pct ?? 0) : 0), 0);
  const roundedTotal = Math.round(total * 10) / 10;
  const patch = (i: number, p: Partial<MealDraft>) => setDraft((d) => d.map((m, j) => (j === i ? { ...m, ...p } : m)));

  const submit = () => {
    if (!draft.some((m) => m.enabled && (m.pct ?? 0) > 0)) {
      setError(t('preferences.mealsAtLeastOne'));
      return;
    }
    setError(null);
    const meals: MealSlotPreference[] = draft.map((m) => ({
      key: m.key,
      label: m.label.trim() ? m.label.trim().slice(0, MEAL_LABEL_MAX) : null,
      enabled: m.enabled,
      share: m.enabled ? Math.max(0, (m.pct ?? 0) / 100) : 0,
    }));
    save.mutate(
      { meals },
      {
        onSuccess: () => toast.show(t('preferences.mealsSaved'), { variant: 'success' }),
        onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
      },
    );
  };

  return (
    <Card title={t('preferences.sections.meals')}>
      <p className="mb-3 text-sm text-muted">{t('preferences.mealsHint')}</p>
      <ul className="flex flex-col gap-3" data-testid="pref-meals">
        {draft.map((m, i) => {
          const fallback = defaultMealLabel(m.key, prefs);
          const name = m.label.trim() || fallback;
          const custom = m.key.startsWith('custom_');
          return (
            <li
              key={m.key}
              className="flex flex-col gap-2 rounded-xl border border-divider bg-surface2/50 p-3"
              data-testid={`pref-meal-${m.key}`}
            >
              <div className="flex items-end gap-2">
                <Input
                  className="min-w-0 flex-1"
                  label={t('preferences.mealName', { n: i + 1 })}
                  value={m.label}
                  maxLength={MEAL_LABEL_MAX}
                  placeholder={fallback}
                  onChange={(e) => patch(i, { label: e.target.value })}
                  data-testid={`pref-meal-${m.key}-label`}
                />
                <Switch
                  checked={m.enabled}
                  onChange={(enabled) => patch(i, { enabled })}
                  label={t('preferences.mealEnabled', { meal: name })}
                  data-testid={`pref-meal-${m.key}-enabled`}
                />
              </div>
              <div className="flex items-end gap-2">
                <NumberField
                  className="min-w-0 flex-1"
                  label={t('preferences.mealShare')}
                  unit="%"
                  decimals={1}
                  value={m.enabled ? m.pct : 0}
                  disabled={!m.enabled}
                  onChange={(pct) => patch(i, { pct })}
                  data-testid={`pref-meal-${m.key}-share`}
                />
                {custom && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('preferences.mealRemove', { meal: name })}
                    onClick={() => setDraft((d) => d.filter((_, j) => j !== i))}
                    data-testid={`pref-meal-${m.key}-remove`}
                  >
                    <IconTrash size={20} />
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p
        className={roundedTotal === 100 ? 'mt-3 text-sm text-muted' : 'mt-3 text-sm text-warning'}
        data-testid="pref-meals-total"
      >
        {roundedTotal === 100
          ? t('preferences.mealsTotal', { pct: roundedTotal })
          : t('preferences.mealsTotalAdjust', { pct: roundedTotal })}
      </p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      )}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <Button
          variant="secondary"
          icon={<IconPlus size={20} />}
          disabled={draft.length >= MAX_MEALS}
          onClick={() =>
            setDraft((d) => [
              ...d,
              {
                key: nextCustomMealKey(d.map((x) => ({ key: x.key, label: null, enabled: x.enabled, share: 0 }))),
                label: '',
                enabled: true,
                pct: 0,
              },
            ])
          }
          data-testid="pref-meal-add"
        >
          {t('preferences.mealAdd')}
        </Button>
        <Button block loading={save.isPending} onClick={submit} data-testid="pref-meals-save" className="sm:ms-auto sm:w-auto">
          {t('preferences.mealsSave')}
        </Button>
      </div>
    </Card>
  );
}
