import { useTranslation } from 'react-i18next';
import { APP_LOCALES, type AppLocale, type ThemePreference, type UserPreferences } from '@shared/types';
import { isPseudoLocale, setPseudoLocale } from '../../app/appearance';
import { PSEUDO_ENABLED } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatKcal } from '../../lib/format';
import { SegmentedControl } from '../SegmentedControl';
import { Switch } from '../Switch';

const SELECT_CLASS =
  'min-h-touch w-full rounded-xl border border-border bg-surface2 px-4 text-base text-text hover:border-text/60 focus:border-accent focus:outline-none';

/** Choix de la langue (noms des langues dans leur propre langue). */
export function LanguageSelect({
  value,
  onChange,
  id = 'pref-locale',
}: {
  value: AppLocale;
  onChange: (locale: AppLocale) => void;
  id?: string;
}) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-muted">
        {t('preferences.language')}
      </label>
      <select
        id={id}
        className={SELECT_CLASS}
        value={value}
        onChange={(e) => onChange(e.target.value as AppLocale)}
        data-testid="pref-locale"
      >
        {APP_LOCALES.map((l) => (
          <option key={l.key} value={l.key} lang={l.key}>
            {l.label}
          </option>
        ))}
      </select>
      {PSEUDO_ENABLED && (
        <label className="flex min-h-touch items-center gap-3 text-sm text-muted">
          <input
            type="checkbox"
            className="h-5 w-5 accent-accent"
            defaultChecked={isPseudoLocale()}
            onChange={(e) => setPseudoLocale(e.target.checked)}
            data-testid="pref-pseudo"
          />
          {t('preferences.pseudo')}
        </label>
      )}
    </div>
  );
}

/** Thème : automatique (système), clair ou sombre. */
export function ThemeControl({ value, onChange }: { value: ThemePreference; onChange: (v: ThemePreference) => void }) {
  const { t } = useTranslation(['profile', 'common']);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-muted" id="pref-theme-label">
        {t('preferences.theme')}
      </p>
      <SegmentedControl
        kind="radio"
        ariaLabel={t('preferences.theme')}
        value={value}
        onChange={onChange}
        testIdPrefix="pref-theme"
        options={[
          { value: 'auto', label: t('common:theme.auto') },
          { value: 'light', label: t('common:theme.light') },
          { value: 'dark', label: t('common:theme.dark') },
        ]}
      />
      <p className="text-sm text-muted">{t('preferences.themeHint')}</p>
    </div>
  );
}

/** Mode « grand confort » avec un aperçu (texte et bouton à l'échelle du mode). */
export function ComfortToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation('profile');
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{t('preferences.comfort')}</p>
          <p className="text-sm text-muted">{t('preferences.comfortHint')}</p>
        </div>
        <Switch checked={value} onChange={onChange} label={t('preferences.comfort')} data-testid="pref-comfort" />
      </div>
      <div
        className={cn('rounded-xl border border-divider bg-surface2 p-3', value && 'border-border')}
        aria-hidden="true"
        data-testid="pref-comfort-preview"
      >
        <p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('preferences.comfortPreviewTitle')}</p>
        <p className="mt-1 text-base">{t('preferences.comfortPreviewText', { energy: formatKcal(1250) })}</p>
        <span className="mt-2 inline-flex min-h-touch items-center rounded-xl bg-accent-fill px-4 font-semibold text-on-accent">
          {t('preferences.comfortPreviewButton')}
        </span>
      </div>
    </div>
  );
}

/**
 * Réglages d'affichage essentiels (langue, thème, confort) : étape 1 de l'onboarding et haut de la page
 * Préférences. `onChange` reçoit un changement partiel à appliquer / enregistrer.
 */
export function EssentialDisplayFields({
  prefs,
  onChange,
}: {
  prefs: Pick<UserPreferences, 'locale' | 'theme' | 'comfort'>;
  onChange: (patch: Partial<UserPreferences>) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <LanguageSelect value={prefs.locale} onChange={(locale) => onChange({ locale })} />
      <ThemeControl value={prefs.theme} onChange={(theme) => onChange({ theme })} />
      <ComfortToggle value={prefs.comfort} onChange={(comfort) => onChange({ comfort })} />
    </div>
  );
}

export { SELECT_CLASS };
