import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import type { Appliance, BatchPlanRequest, DietTag, Meal } from '@shared/types';
import { useMealLabel } from '../../lib/meals';
import { useBatchLibrary, useCreatePlan, useKitchen } from '../../api/batch';
import { errorMessage } from '../../api/client';
import { useProfile } from '../../api/hooks';
import { Button, Card, PageHeader, Switch, useWideLayout } from '../../components';
import { Chip, TagChip } from '../../components/batch/Chip';
import {
  addTags,
  APPLIANCE_OPTIONS,
  defaultBatchRequest,
  DIETS,
  formatMinutes,
  LIMITS,
  mealTarget,
  toggleIn,
  validateBatchRequest,
} from '../../lib/batch';
import { formatGrams, formatKcal, todayISO } from '../../lib/format';
import { useOnlineStatus } from '../../lib/useOnlineStatus';

const FALLBACK_APPLIANCES: Appliance[] = ['oven', 'hob'];

const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

/** `/nutrition/batch/nouveau` : paramètres de génération (tous modifiables à chaque plan). */
export function BatchNewPage() {
  const { t } = useTranslation('batch');
  const mealName = useMealLabel();
  useWideLayout();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const kitchen = useKitchen();
  const profile = useProfile();
  const create = useCreatePlan();
  const library = useBatchLibrary();
  const libraryCount = library.data?.length ?? null;
  const [req, setReq] = useState<BatchPlanRequest>(() => defaultBatchRequest(todayISO(), FALLBACK_APPLIANCES));
  const appliancesTouched = useRef(false);
  const [exclusionText, setExclusionText] = useState('');
  const [wishText, setWishText] = useState('');
  const [tagError, setTagError] = useState<{
    field: 'exclusions' | 'wishes';
    message: string;
  } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Appareils pré-remplis depuis « Ma cuisine » (tant que l'utilisateur ne les a pas modifiés).
  useEffect(() => {
    if (kitchen.data && !appliancesTouched.current) {
      setReq((r) => ({ ...r, appliances: [...kitchen.data.appliances] }));
    }
  }, [kitchen.data]);

  const set = <K extends keyof BatchPlanRequest>(k: K, v: BatchPlanRequest[K]) => {
    setFormError(null);
    setReq((r) => ({ ...r, [k]: v }));
  };

  const commitTags = (field: 'exclusions' | 'wishes', text: string, base: BatchPlanRequest = req): BatchPlanRequest => {
    const limits = field === 'exclusions' ? LIMITS.exclusions : LIMITS.wishes;
    const { list, error } = addTags(base[field], text, limits);
    setTagError(error ? { field, message: error } : null);
    return { ...base, [field]: list };
  };

  const addTag = (field: 'exclusions' | 'wishes') => {
    const text = field === 'exclusions' ? exclusionText : wishText;
    setReq(commitTags(field, text));
    if (field === 'exclusions') setExclusionText('');
    else setWishText('');
  };

  const onSubmit = () => {
    // Les mots-clés encore dans les champs sont pris en compte.
    let final = req;
    if (exclusionText.trim()) final = commitTags('exclusions', exclusionText, final);
    if (wishText.trim()) final = commitTags('wishes', wishText, final);
    setReq(final);
    setExclusionText('');
    setWishText('');
    // Phase 10 : plus de recherche automatique, le plan n'utilise que la bibliothèque.
    final = { ...final, use_library: true };
    const err = libraryCount === 0 ? libraryEmptyMessage() : validateBatchRequest(final);
    if (err) {
      setFormError(err);
      return;
    }
    create.mutate(final, {
      onSuccess: (s) => navigate(`/nutrition/batch/${s.id}`, { replace: true }),
      onError: (e) => setFormError(errorMessage(e)),
    });
  };

  const targets = profile.data?.targets ?? null;
  const bothMain = req.meals.includes('lunch') && req.meals.includes('dinner');

  return (
    <>
      <PageHeader title={t('new.title')} back />
      {/* PC : deux colonnes de réglages, puis le récapitulatif et le bouton centrés. */}
      <form
        className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit();
        }}
      >
        <div className="flex flex-col gap-4">
          <Card title={t('new.period')}>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('new.start')}>
                {(id) => (
                  <input
                    id={id}
                    type="date"
                    value={req.start_date}
                    onChange={(e) => set('start_date', e.target.value)}
                    data-testid="batch-start-date"
                    className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-3 text-base text-text"
                  />
                )}
              </Field>
              <Field label={t('new.days')}>
                {(id) => (
                  <Select
                    id={id}
                    value={req.days}
                    options={range(LIMITS.days.min, LIMITS.days.max)}
                    onChange={(v) => set('days', v)}
                    testId="batch-days"
                  />
                )}
              </Field>
            </div>
          </Card>

          <Card title={t('new.meals')}>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('new.meals')}>
              {mealName.standard().map((m) => (
                <Chip
                  key={m.key}
                  selected={req.meals.includes(m.key)}
                  onToggle={() =>
                    set(
                      'meals',
                      mealName
                        .standard()
                        .map((x) => x.key)
                        .filter((k) => (k === m.key ? !req.meals.includes(k) : req.meals.includes(k))),
                    )
                  }
                  data-testid={`batch-meal-${m.key}`}
                >
                  {m.label}
                </Chip>
              ))}
            </div>
            {req.meals.length > 0 && (
              <div className="mt-3 rounded-xl bg-surface2 p-3 text-sm" data-testid="batch-meal-targets">
                {targets ? (
                  <>
                    <p className="mb-1 font-semibold text-muted">{t('new.targets')}</p>
                    <ul className="flex flex-col gap-0.5">
                      {mealName
                        .standard()
                        .filter((m) => req.meals.includes(m.key))
                        .map((m) => {
                          const target = mealTarget(targets, m.key as Meal);
                          return (
                            <li key={m.key} className="flex flex-wrap justify-between gap-x-2 tabular-nums">
                              <span>{m.label}</span>
                              <span>
                                {formatKcal(target.kcal)} ·{' '}
                                <span className="text-protein">
                                  {t('plan.proteinShort', {
                                    value: formatGrams(target.protein_g, 0),
                                  })}
                                </span>
                              </span>
                            </li>
                          );
                        })}
                    </ul>
                  </>
                ) : (
                  <p className="text-muted">{t('new.noProfile')}</p>
                )}
              </div>
            )}
          </Card>

          <Card title={t('new.recipesTime')}>
            <div className="flex flex-col gap-4">
              <Field label={t('new.recipeCount')}>
                {(id) => (
                  <Select
                    id={id}
                    value={req.recipe_count}
                    options={range(LIMITS.recipes.min, LIMITS.recipes.max)}
                    onChange={(v) => set('recipe_count', v)}
                    testId="batch-recipe-count"
                  />
                )}
              </Field>
              <div className="flex items-center gap-3">
                <span className="flex-1">
                  <span className="block font-medium">{t('new.sameDish')}</span>
                  <span className="block text-sm text-muted">{bothMain ? t('new.sameDishOn') : t('new.sameDishOff')}</span>
                </span>
                <Switch
                  checked={req.same_dish_lunch_dinner}
                  onChange={(v) => set('same_dish_lunch_dinner', v)}
                  label={t('new.sameDish')}
                  data-testid="batch-same-dish"
                />
              </div>
              <RangeField
                label={t('new.sessionMax')}
                value={req.max_session_minutes}
                {...LIMITS.session}
                onChange={(v) => set('max_session_minutes', v)}
                testId="batch-session-minutes"
              />
              <RangeField
                label={t('new.recipeMax')}
                value={req.max_recipe_minutes}
                {...LIMITS.recipe}
                onChange={(v) => set('max_recipe_minutes', v)}
                testId="batch-recipe-minutes"
              />
            </div>
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title={t('new.dietTastes')}>
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-2" role="group" aria-label={t('new.diet')}>
                {DIETS.map((d) => (
                  <Chip
                    key={d.key}
                    selected={req.diet.includes(d.key)}
                    onToggle={() => set('diet', toggleIn<DietTag>(req.diet, d.key))}
                    data-testid={`batch-diet-${d.key}`}
                  >
                    {d.label}
                  </Chip>
                ))}
              </div>
              <TagInput
                label={t('new.exclusions')}
                placeholder={t('new.exclusionsPlaceholder')}
                value={exclusionText}
                onChange={setExclusionText}
                onAdd={() => addTag('exclusions')}
                tags={req.exclusions}
                onRemove={(t) =>
                  set(
                    'exclusions',
                    req.exclusions.filter((x) => x !== t),
                  )
                }
                error={tagError?.field === 'exclusions' ? tagError.message : null}
                testId="batch-exclusion-input"
              />
              <TagInput
                label={t('new.wishes')}
                placeholder={t('new.wishesPlaceholder')}
                value={wishText}
                onChange={setWishText}
                onAdd={() => addTag('wishes')}
                tags={req.wishes}
                onRemove={(t) =>
                  set(
                    'wishes',
                    req.wishes.filter((x) => x !== t),
                  )
                }
                error={tagError?.field === 'wishes' ? tagError.message : null}
                testId="batch-wish-input"
              />
              <Field label={t('new.people')}>
                {(id) => (
                  <Select
                    id={id}
                    value={req.extra_people}
                    options={range(LIMITS.people.min, LIMITS.people.max)}
                    onChange={(v) => set('extra_people', v)}
                    testId="batch-extra-people"
                    format={(n) => (n === 0 ? t('new.nobody') : t('new.adults', { count: n }))}
                  />
                )}
              </Field>
            </div>
          </Card>

          <Card title={t('new.appliances')}>
            <div className="flex flex-wrap gap-2" role="group" aria-label={t('new.appliancesAria')}>
              {APPLIANCE_OPTIONS.map((a) => (
                <Chip
                  key={a.key}
                  selected={req.appliances.includes(a.key)}
                  onToggle={() => {
                    appliancesTouched.current = true;
                    set('appliances', toggleIn(req.appliances, a.key));
                  }}
                  data-testid={`batch-appliance-${a.key}`}
                >
                  {a.label}
                </Chip>
              ))}
            </div>
          </Card>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-2xl">
          <LibraryNotice count={libraryCount} wanted={req.recipe_count} />

          <p className="px-1 text-sm text-muted">{t('new.libraryInfo')}</p>

          {formError && (
            <p role="alert" className="rounded-xl border border-danger/50 bg-danger/10 p-3 text-danger" data-testid="batch-form-error">
              {formError}
            </p>
          )}
          {!online && (
            <p role="status" className="text-sm text-carbs">
              {t('new.offline')}
            </p>
          )}

          <div
            className="sticky z-10"
            style={{
              bottom: 'calc(var(--nav-height) + var(--safe-bottom) + 12px)',
            }}
          >
            <Button
              type="submit"
              size="lg"
              block
              loading={create.isPending}
              disabled={!online}
              data-testid="batch-submit"
              className="shadow-lg shadow-black/40"
            >
              {t('new.submit')}
            </Button>
          </div>
        </div>
      </form>
    </>
  );
}

const libraryEmptyMessage = () => i18n.t('batch:new.libraryEmpty');

/** Le plan ne puise que dans la bibliothèque : on prévient si elle contient moins de recettes que demandé. */
function LibraryNotice({ count, wanted }: { count: number | null; wanted: number }) {
  const { t } = useTranslation('batch');
  if (count === null) return null;
  const short = count < wanted;
  return (
    <div
      className={short ? 'rounded-2xl border border-carbs/40 bg-carbs/10 p-4' : 'rounded-2xl border border-divider bg-surface p-4'}
      data-testid="batch-library-notice"
    >
      <p className="text-sm">
        {count === 0
          ? t('new.libraryEmpty')
          : short
            ? t('new.libraryShort', {
                count,
                wanted,
                recipes: t('new.recipeWord', { count: count > 1 ? 2 : 1 }),
                asked: t('new.askedWord', { count: wanted > 1 ? 2 : 1 }),
              })
            : t('new.libraryCount', { count })}
      </p>
      {(short || count === 0) && (
        <Link
          to="/nutrition/batch/bibliotheque"
          data-testid="batch-import-link"
          className="mt-1 inline-flex min-h-touch items-center font-semibold text-accent"
        >
          {t('new.importLink')}
        </Link>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function Select({
  id,
  value,
  options,
  onChange,
  testId,
  format = (n) => String(n),
}: {
  id: string;
  value: number;
  options: number[];
  onChange: (v: number) => void;
  testId: string;
  format?: (n: number) => string;
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      data-testid={testId}
      className="min-h-touch w-full rounded-xl border border-border bg-surface2 px-3 text-base tabular-nums text-text"
    >
      {options.map((n) => (
        <option key={n} value={n}>
          {format(n)}
        </option>
      ))}
    </select>
  );
}

function RangeField({
  label,
  value,
  min,
  max,
  step,
  onChange,
  testId,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  testId: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between">
        <label htmlFor={id} className="font-medium">
          {label}
        </label>
        <span className="text-lg font-bold tabular-nums text-accent" data-testid={`${testId}-value`}>
          {formatMinutes(value)}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={formatMinutes(value)}
        onChange={(e) => onChange(Number(e.target.value))}
        data-testid={testId}
        className="h-12 w-full accent-accent"
      />
      <div className="flex justify-between text-xs tabular-nums text-muted" aria-hidden="true">
        <span>{formatMinutes(min)}</span>
        <span>{formatMinutes(max)}</span>
      </div>
    </div>
  );
}

function TagInput({
  label,
  placeholder,
  value,
  onChange,
  onAdd,
  tags,
  onRemove,
  error,
  testId,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onAdd: () => void;
  tags: string[];
  onRemove: (t: string) => void;
  error: string | null;
  testId: string;
}) {
  const { t } = useTranslation('batch');
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        {label}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          type="text"
          value={value}
          placeholder={placeholder}
          enterKeyHint="done"
          maxLength={200}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onAdd();
            }
          }}
          aria-invalid={error ? true : undefined}
          data-testid={testId}
          className="min-h-touch min-w-0 flex-1 rounded-xl border border-border bg-surface2 px-4 text-base text-text placeholder:text-muted/70 focus:border-accent focus:outline-none"
        />
        <Button
          variant="secondary"
          onClick={onAdd}
          disabled={!value.trim()}
          aria-label={t('new.addTo', { label: label.toLocaleLowerCase() })}
        >
          {t('new.add')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {tags.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label={label}>
          {tags.map((t) => (
            <TagChip key={t} label={t} onRemove={() => onRemove(t)} />
          ))}
        </div>
      )}
    </div>
  );
}
