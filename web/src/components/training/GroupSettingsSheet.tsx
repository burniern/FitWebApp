import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GROUP_MAX_ROUNDS, type ExerciseGroup, type ExerciseGroupKind } from '@shared/types';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { NumberField } from '../NumberField';
import { SegmentedControl } from '../SegmentedControl';

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)));

/**
 * Réglages d'un superset / circuit (phase 20) : type, nombre de tours (modèles et programmes seulement ; en séance,
 * les séries réelles font foi) et repos après le dernier exercice du tour.
 */
export function GroupSettingsSheet({
  group,
  onClose,
  onApply,
  showRounds,
}: {
  group: ExerciseGroup | null;
  onClose: () => void;
  onApply: (patch: Pick<ExerciseGroup, 'kind' | 'rounds' | 'rest_s'>) => void;
  showRounds: boolean;
}) {
  const { t } = useTranslation('training');
  const [kind, setKind] = useState<ExerciseGroupKind>('superset');
  const [rounds, setRounds] = useState<number | null>(3);
  const [rest, setRest] = useState<number | null>(90);

  useEffect(() => {
    if (!group) return;
    setKind(group.kind);
    setRounds(group.rounds);
    setRest(group.rest_s);
  }, [group]);

  const apply = () => {
    if (!group) return;
    onApply({
      kind,
      rounds: clamp(rounds ?? group.rounds, 1, GROUP_MAX_ROUNDS),
      rest_s: clamp(rest ?? group.rest_s, 0, 900),
    });
  };

  return (
    <BottomSheet
      open={group !== null}
      onClose={onClose}
      title={group ? t('group.settingsTitle', { key: group.key }) : undefined}
      footer={
        <div className="pb-3">
          <Button block onClick={apply} data-testid="group-apply">
            {t('group.apply')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4" data-testid="group-settings">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium text-muted">{t('group.kind')}</span>
          <SegmentedControl
            kind="radio"
            ariaLabel={t('group.kind')}
            value={kind}
            onChange={setKind}
            testIdPrefix="group-kind"
            options={[
              { value: 'superset', label: t('group.kinds.superset') },
              { value: 'circuit', label: t('group.kinds.circuit') },
            ]}
          />
          <p className="text-sm text-muted">{t(`group.kindHint.${kind}`)}</p>
        </div>
        <div className={showRounds ? 'grid grid-cols-1 gap-3 min-[400px]:grid-cols-2' : 'grid grid-cols-1 gap-3'}>
          {showRounds && (
            <NumberField label={t('group.rounds')} integer value={rounds} onChange={setRounds} data-testid="group-rounds" />
          )}
          <NumberField label={t('group.rest')} integer value={rest} onChange={setRest} data-testid="group-rest" />
        </div>
      </div>
    </BottomSheet>
  );
}
