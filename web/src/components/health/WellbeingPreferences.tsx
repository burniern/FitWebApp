import { useTranslation } from 'react-i18next';
import type { WellbeingSettings } from '@shared/types';
import { errorMessage } from '../../api/client';
import { DEFAULT_WELLBEING_SETTINGS, useSaveWellbeingSettings, useWellbeingSettings } from '../../api/health';
import { Card } from '../Card';
import { Switch } from '../Switch';
import { useToast } from '../Toast';

/**
 * Préférences › Bien-être : masquer tout le suivi, activer la tension et la fréquence cardiaque au repos
 * (désactivées par défaut), afficher la carte sur Aujourd'hui (désactivée par défaut).
 */
export function WellbeingPreferences() {
  const { t } = useTranslation('health');
  const toast = useToast();
  const settings = useWellbeingSettings();
  const save = useSaveWellbeingSettings();
  const s = settings.data ?? DEFAULT_WELLBEING_SETTINGS;
  const update = (patch: Partial<WellbeingSettings>) =>
    save.mutate({ ...s, ...patch }, { onError: (e) => toast.show(errorMessage(e), { variant: 'error' }) });

  const rows: Array<{ key: keyof WellbeingSettings; disabled?: boolean }> = [
    { key: 'enabled' },
    { key: 'vitals_enabled', disabled: !s.enabled },
    { key: 'today_card', disabled: !s.enabled },
  ];

  return (
    <Card title={t('prefs.title')} data-testid="pref-wellbeing">
      {rows.map((r, i) => (
        <div key={r.key} className={i > 0 ? 'mt-4 flex items-center justify-between gap-3 border-t border-divider pt-4' : 'flex items-center justify-between gap-3'}>
          <div className="min-w-0">
            <p className="font-semibold">{t(`prefs.${r.key}`)}</p>
            <p className="text-sm text-muted">{t(`prefs.${r.key}Hint`)}</p>
          </div>
          <Switch
            checked={s[r.key]}
            disabled={r.disabled || settings.isPending}
            onChange={(v) => update({ [r.key]: v })}
            label={t(`prefs.${r.key}`)}
            data-testid={`pref-wellbeing-${r.key}`}
          />
        </div>
      ))}
    </Card>
  );
}
