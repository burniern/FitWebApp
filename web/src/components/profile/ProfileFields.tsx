import { useTranslation } from 'react-i18next';
import type { Goal } from '@shared/types';
import { formatNumber, formatQuantity, todayISO } from '../../lib/format';
import { displayUnit, toDisplay } from '../../lib/units';
import {
  ACTIVITY_OPTIONS,
  DEFAULT_RATE,
  GOAL_OPTIONS,
  RATE_OPTIONS,
  SEX_OPTIONS,
  type DraftErrors,
  type ProfileDraft,
} from '../../lib/profile';
import { ChoiceCard } from '../ChoiceCard';
import { Input } from '../Input';
import { UnitInput } from '../UnitInput';
import { SegmentedControl } from '../SegmentedControl';

export interface FieldsProps {
  draft: ProfileDraft;
  errors: DraftErrors;
  onChange: (patch: Partial<ProfileDraft>) => void;
  /** Préfixe des data-testid (« onb » dans l'assistant). */
  idPrefix?: string;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role="alert" className="text-sm text-danger">
      {message}
    </p>
  );
}

function SexSymbol({ sex }: { sex: 'male' | 'female' }) {
  return (
    <span className="text-4xl leading-none" aria-hidden="true">
      {sex === 'male' ? '♂' : '♀'}
    </span>
  );
}

export function SexBirthFields({ draft, errors, onChange, idPrefix = 'onb' }: FieldsProps) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium text-muted">{t('fields.sex')}</legend>
        <div role="radiogroup" aria-label={t('fields.sex')} className="grid grid-cols-2 gap-3">
          {SEX_OPTIONS.map((o) => (
            <ChoiceCard
              key={o.value}
              large
              selected={draft.sex === o.value}
              onSelect={() => onChange({ sex: o.value })}
              title={o.label}
              icon={<SexSymbol sex={o.value} />}
              testId={`${idPrefix}-sex-${o.value}`}
            />
          ))}
        </div>
        <FieldError message={errors.sex} />
      </fieldset>
      <Input
        label={t('fields.birthDate')}
        type="date"
        max={todayISO()}
        min="1920-01-01"
        value={draft.birth_date}
        onChange={(e) => onChange({ birth_date: e.target.value })}
        error={errors.birth_date}
        data-testid={`${idPrefix}-birthdate`}
      />
    </div>
  );
}

export function BodyFields({ draft, errors, onChange, idPrefix = 'onb' }: FieldsProps) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-5">
      <UnitInput
        quantity="height"
        label={t('fields.height')}
        integer
        decimals={0}
        value={draft.height_cm}
        onChange={(v) => onChange({ height_cm: v })}
        error={errors.height_cm}
        placeholder={t('fields.heightPlaceholder')}
        data-testid={`${idPrefix}-height`}
      />
      <UnitInput
        quantity="weight"
        label={t('fields.weight')}
        decimals={1}
        value={draft.weight_kg}
        onChange={(v) => onChange({ weight_kg: v })}
        error={errors.weight_kg}
        placeholder={t('fields.weightPlaceholder')}
        hint={t('fields.weightHint')}
        data-testid={`${idPrefix}-weight`}
      />
    </div>
  );
}

export function ActivityField({ draft, errors, onChange, idPrefix = 'onb' }: FieldsProps) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={t('fields.activity')} className="flex flex-col gap-2">
        {ACTIVITY_OPTIONS.map((o) => (
          <ChoiceCard
            key={o.value}
            selected={draft.activity_level === o.value}
            onSelect={() => onChange({ activity_level: o.value })}
            title={o.label}
            description={o.description}
            testId={`${idPrefix}-activity-${o.value}`}
          />
        ))}
      </div>
      <FieldError message={errors.activity_level} />
    </div>
  );
}

export function GoalField({ draft, errors, onChange, idPrefix = 'onb' }: FieldsProps) {
  const { t } = useTranslation(['profile', 'common']);
  const goal = draft.goal;
  const rates = goal ? RATE_OPTIONS[goal] : [];
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div role="radiogroup" aria-label={t('fields.goal')} className="flex flex-col gap-2">
          {GOAL_OPTIONS.map((o) => (
            <ChoiceCard
              key={o.value}
              selected={goal === o.value}
              onSelect={() =>
                onChange({
                  goal: o.value,
                  weekly_rate_kg: o.value === goal ? draft.weekly_rate_kg : DEFAULT_RATE[o.value as Goal],
                })
              }
              title={o.label}
              description={o.description}
              testId={`${idPrefix}-goal-${o.value}`}
            />
          ))}
        </div>
        <FieldError message={errors.goal} />
      </div>
      {goal && goal !== 'maintain' && (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-muted">
            {goal === 'lose' ? t('fields.rateLose', { unit: displayUnit('weight') }) : t('fields.rateGain', { unit: displayUnit('weight') })}
          </p>
          <SegmentedControl
            ariaLabel={goal === 'lose' ? t('fields.rateLoseAria') : t('fields.rateGainAria')}
            options={rates.map((r) => ({ value: String(r), label: formatNumber(toDisplay('weight', r), 2) }))}
            value={String(draft.weekly_rate_kg)}
            onChange={(v) => onChange({ weekly_rate_kg: Number(v) })}
            testIdPrefix={`${idPrefix}-rate`}
            kind="radio"
          />
          <p className="text-sm text-muted">
            {goal === 'lose'
              ? t('fields.rateLoseTip', { amount: formatQuantity('weight', 0.5, 2) })
              : t('fields.rateGainTip', { amount: formatQuantity('weight', 0.25, 2) })}
          </p>
          <FieldError message={errors.weekly_rate_kg} />
        </div>
      )}
    </div>
  );
}
