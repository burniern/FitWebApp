import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Trans, useTranslation } from 'react-i18next';
import type { CoachSuggestion, GymEquipment, WorkoutSet } from '@shared/types';
import { plateLoading, type LoadSource } from '@shared/coach';
import { BottomSheet, Button } from '../../../components';
import { cn } from '../../../lib/cn';
import { badgeFor, KIND_ORDER, kgText, kindLabel, plateText, reasonText, type BadgeTone } from '../../../lib/coach';
import { getFormatLocale } from '../../../lib/format';

export const BADGE_TONES: Record<BadgeTone, string> = {
  up: 'border-accent/60 bg-accent/15 text-accent',
  reps: 'border-protein/60 bg-protein/15 text-protein',
  same: 'border-border bg-surface2 text-text',
  first: 'border-carbs/60 bg-carbs/15 text-carbs',
};

/** Valeur du sélecteur d'équipement : identifiant, ou « none » (pas par défaut, matériel non configuré). */
export const NO_EQUIPMENT = 'none';

interface CoachPanelProps {
  exerciseName: string;
  suggestion?: CoachSuggestion;
  block: WorkoutSet[];
  equipment: GymEquipment[];
  equipmentId: number | null;
  src: LoadSource;
  onChangeEquipment: (equipmentId: number | null) => void;
  /** Mode grand confort : sélecteur d'équipement masqué s'il n'y a qu'un choix possible. */
  comfort?: boolean;
  /** Phase 18 : exercice doux (sans charge) ou au temps — ni équipement ni chargement de barre. */
  gentle?: boolean;
}

/** Sélecteur d'équipement trié par type puis par nom (langue courante). */
export function EquipmentSelect({
  exerciseName,
  equipment,
  equipmentId,
  onChange,
  className,
}: {
  exerciseName: string;
  equipment: GymEquipment[];
  equipmentId: number | null;
  onChange: (equipmentId: number | null) => void;
  className?: string;
}) {
  const { t } = useTranslation(['coach', 'common']);
  const sorted = [...equipment].sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.name.localeCompare(b.name, getFormatLocale()),
  );
  return (
    <label className={cn('flex flex-col gap-1', className)}>
      <span className="px-1 text-xs font-medium uppercase tracking-wide text-muted">{t('panel.equipment')}</span>
      <select
        data-testid="equipment-select"
        aria-label={t('panel.equipmentFor', { name: exerciseName })}
        value={equipmentId !== null ? String(equipmentId) : NO_EQUIPMENT}
        onChange={(e) => onChange(e.target.value === NO_EQUIPMENT ? null : Number(e.target.value))}
        className="min-h-touch w-full min-w-0 truncate rounded-xl border border-border bg-surface2 px-3 text-base text-text focus:border-accent focus:outline-none"
      >
        <option value={NO_EQUIPMENT}>{t('panel.noEquipment')}</option>
        {sorted.map((e) => (
          <option key={e.id} value={String(e.id)}>
            {t('panel.equipmentOption', { kind: kindLabel(e.kind), name: e.name })}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Feuille « Stagnation » : conseils, rien n'est modifié automatiquement. */
export function StagnationSheet({ open, onClose, exerciseName }: { open: boolean; onClose: () => void; exerciseName: string }) {
  const { t } = useTranslation(['coach', 'common']);
  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t('stagnation.title')}
      footer={
        <div className="pb-3">
          <Button block onClick={onClose}>
            {t('stagnation.ok')}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3 text-base" data-testid="stagnation-tips">
        <p className="text-muted">{t('stagnation.intro', { name: exerciseName })}</p>
        <ul className="flex list-disc flex-col gap-2 ps-5">
          <li>{t('stagnation.sleep')}</li>
          <li>
            {t('stagnation.nutrition')}{' '}
            <Link to="/profil/objectifs" className="font-semibold text-accent underline">
              {t('stagnation.checkGoals')}
            </Link>
          </li>
          <li>{t('stagnation.technique')}</li>
          <li>{t('stagnation.variant')}</li>
          <li>{t('stagnation.deload')}</li>
        </ul>
      </div>
    </BottomSheet>
  );
}

/** Badge du coach (avec explication au toucher), stagnation, sélecteur d'équipement et chargement de barre. */
export function CoachPanel({ exerciseName, suggestion, block, equipment, equipmentId, src, onChangeEquipment, comfort, gentle }: CoachPanelProps) {
  const { t } = useTranslation(['coach', 'common']);
  const [explain, setExplain] = useState(false);
  const [stagnation, setStagnation] = useState(false);
  const badge = suggestion ? badgeFor(suggestion) : null;
  const current = block.find((s) => !s.done && !s.is_warmup) ?? block.find((s) => !s.is_warmup);
  const barWeight = current?.weight_kg ?? suggestion?.weight_kg ?? null;
  const loading = !gentle && src.kind === 'barbell' && barWeight !== null ? plateLoading(barWeight, src.bar_kg, src.plates_kg) : null;
  // Grand confort : pas de sélecteur s'il n'y a aucun équipement configuré (un seul choix possible).
  const showSelect = !gentle && (!comfort || equipment.length > 0);

  return (
    <div className="flex flex-col gap-2 px-1.5 pb-2">
      {(badge || suggestion?.stagnation) && (
        <div className="flex flex-wrap items-center gap-2">
          {badge && suggestion && (
            <button
              type="button"
              data-testid="coach-badge"
              aria-expanded={explain}
              aria-label={t(explain ? 'panel.badgeHide' : 'panel.badgeShow', { label: badge.label })}
              onClick={() => setExplain((v) => !v)}
              className={cn('min-h-touch rounded-xl border px-3 text-base font-semibold tabular-nums', BADGE_TONES[badge.tone])}
            >
              {badge.label}
            </button>
          )}
          {suggestion?.stagnation && (
            <button
              type="button"
              data-testid="stagnation-badge"
              onClick={() => setStagnation(true)}
              className="min-h-touch rounded-xl border border-danger/50 bg-danger/10 px-3 text-base font-semibold text-danger"
              aria-label={t('stagnation.seeTips')}
            >
              {t('stagnation.title')}
            </button>
          )}
        </div>
      )}
      {explain && suggestion && (
        <p data-testid="coach-explain" className="rounded-xl bg-surface2 p-3 text-sm leading-relaxed">
          {reasonText(suggestion)}
          {suggestion.default_steps && (
            <>
              {' '}
              <Trans
                t={t}
                i18nKey="panel.configureForExact"
                components={{ link: <Link to="/profil/materiel" className="font-semibold text-accent underline" /> }}
              />
            </>
          )}
        </p>
      )}

      {showSelect && <EquipmentSelect exerciseName={exerciseName} equipment={equipment} equipmentId={equipmentId} onChange={onChangeEquipment} />}

      {loading && barWeight !== null && (
        <p data-testid="plate-loading" className="rounded-xl bg-surface2 px-3 py-2 text-sm tabular-nums">
          <span className="text-muted">{t('panel.loadingFor', { weight: kgText(barWeight) })} </span>
          <span className="font-semibold">{plateText(loading)}</span>
          {!loading.exact && <span className="block text-carbs">{t('panel.notExact', { weight: kgText(loading.total_kg) })}</span>}
        </p>
      )}

      <StagnationSheet open={stagnation} onClose={() => setStagnation(false)} exerciseName={exerciseName} />
    </div>
  );
}
