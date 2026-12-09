import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { REPORT_SECTIONS, type ReportSection } from '@shared/types';
import { useWellbeingSettings } from '../../api/health';
import { Button, Card, Input, PageHeader, SegmentedControl, Switch, useWideLayout } from '../../components';
import { IconPrint } from '../../components/icons';
import { todayISO } from '../../lib/format';
import { presetRange, REPORT_PRESETS, reportSearch } from '../../lib/health';

type Preset = `${(typeof REPORT_PRESETS)[number]}` | 'custom';

/** /profil/rapport : période et sections du rapport pour le médecin ou le coach, puis page imprimable. */
export function ReportPage() {
  const { t } = useTranslation('health');
  const navigate = useNavigate();
  const settings = useWellbeingSettings();
  useWideLayout();
  const today = todayISO();
  const [preset, setPreset] = useState<Preset>('90');
  const [custom, setCustom] = useState(() => presetRange(90, today));
  const range = preset === 'custom' ? custom : presetRange(Number(preset), today);
  const available = REPORT_SECTIONS.filter((s) => {
    if (s === 'wellbeing') return settings.data?.enabled ?? true;
    if (s === 'vitals') return Boolean(settings.data?.enabled && settings.data.vitals_enabled);
    return true;
  });
  const [chosen, setChosen] = useState<ReportSection[]>(['weight', 'nutrition', 'training']);
  const sections = available.filter((s) => chosen.includes(s));
  const invalid = !range.from || !range.to || range.from > range.to || range.to > today;

  return (
    <>
      <PageHeader title={t('report.title')} subtitle={t('report.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start" data-testid="report-setup">
        <Card title={t('report.period')}>
          <div className="flex flex-col gap-4">
            <SegmentedControl
              kind="radio"
              ariaLabel={t('report.period')}
              options={[
                ...REPORT_PRESETS.map((d) => ({ value: `${d}` as Preset, label: t('report.lastDays', { count: d }) })),
                { value: 'custom' as Preset, label: t('report.custom') },
              ]}
              value={preset}
              onChange={setPreset}
              size="sm"
              testIdPrefix="report-preset"
            />
            {preset === 'custom' && (
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label={t('report.from')}
                  type="date"
                  value={custom.from}
                  max={today}
                  onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
                  data-testid="report-from"
                />
                <Input
                  label={t('report.to')}
                  type="date"
                  value={custom.to}
                  max={today}
                  onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
                  data-testid="report-to"
                />
              </div>
            )}
            {invalid && (
              <p role="alert" className="text-sm font-medium text-danger">
                {t('report.invalidPeriod')}
              </p>
            )}
          </div>
        </Card>

        <Card title={t('report.sectionsTitle')}>
          <ul className="divide-y divide-divider">
            {available.map((s) => (
              <li key={s} className="flex min-h-touch-lg items-center justify-between gap-3">
                <span className="font-medium">{t(`report.sections.${s}`)}</span>
                <Switch
                  checked={chosen.includes(s)}
                  onChange={(on) => setChosen((c) => (on ? [...c, s] : c.filter((x) => x !== s)))}
                  label={t(`report.sections.${s}`)}
                  data-testid={`report-section-${s}`}
                />
              </li>
            ))}
          </ul>
        </Card>

        <div className="flex flex-col gap-3 lg:col-span-2 lg:mx-auto lg:w-full lg:max-w-md">
          <p className="text-sm text-muted">{t('report.privacy')}</p>
          <Button
            size="lg"
            block
            icon={<IconPrint size={22} />}
            disabled={invalid || sections.length === 0}
            onClick={() => navigate(`/rapport?${reportSearch({ ...range, sections })}`)}
            data-testid="report-open"
          >
            {t('report.open')}
          </Button>
        </div>
      </div>
    </>
  );
}
