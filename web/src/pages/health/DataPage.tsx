import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  EXPORT_DOMAINS,
  IMPORT_KINDS,
  type ExportDomain,
  type ImportKind,
  type ImportMode,
  type ImportPreview,
  type ImportRequest,
  type ImportResult,
} from '@shared/types';
import { errorMessage, isApiError } from '../../api/client';
import { fetchCsvExport, useCommitImport, useImportPreview } from '../../api/health';
import { Button, Card, Input, PageHeader, SegmentedControl, useToast, useWideLayout } from '../../components';
import { SELECT_CLASS } from '../../components/profile/DisplayPreferences';
import { IconFile, IconShare } from '../../components/icons';
import { downloadFile } from '../../lib/accountRules';
import { AppleFileError, appleHealthImportContent, appleHealthIsEmpty, readAppleHealthFile } from '../../lib/appleHealthFile';
import { addDaysISO, formatNumber, todayISO } from '../../lib/format';
import { formatBytes, importErrorMessage, readTextFile } from '../../lib/health';
import { getPreferences } from '../../lib/preferences';

/** Limites du serveur (server/src/services/dataImport.ts). */
const IMPORT_MAX_BYTES = 5 * 1024 * 1024;

type Source = 'csv' | 'mfp' | 'json' | 'apple';
const SOURCES: readonly Source[] = ['csv', 'mfp', 'json', 'apple'];
type ExportPeriod = '30' | '365' | 'all';

/** /profil/donnees : export CSV par domaine et import CSV / JSON / MyFitnessPal / Apple Santé (docs/DONNEES.md). */
export function DataPage() {
  const { t } = useTranslation('health');
  useWideLayout();
  return (
    <>
      <PageHeader title={t('data.title')} subtitle={t('data.subtitle')} back />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
        <ExportCard />
        <ImportCard />
      </div>
    </>
  );
}

function ExportCard() {
  const { t } = useTranslation('health');
  const toast = useToast();
  const [period, setPeriod] = useState<ExportPeriod>('365');
  const [sep, setSep] = useState<'semicolon' | 'comma'>(() => (getPreferences().locale === 'en' ? 'comma' : 'semicolon'));
  const [busy, setBusy] = useState<ExportDomain | null>(null);

  const download = async (domain: ExportDomain) => {
    const today = todayISO();
    const from = period === 'all' ? '1990-01-01' : addDaysISO(today, -(Number(period) - 1));
    setBusy(domain);
    try {
      const file = await fetchCsvExport(domain, from, today, sep);
      downloadFile(file.filename, file.content, 'text/csv;charset=utf-8');
      toast.show(t('export.done'), { variant: 'success' });
    } catch (e) {
      toast.show(errorMessage(e), { variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={t('export.title')} data-testid="export-card">
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted">{t('export.text')}</p>
        <SegmentedControl
          kind="radio"
          ariaLabel={t('export.period')}
          options={(['30', '365', 'all'] as const).map((value) => ({ value, label: t(`export.periods.${value}`) }))}
          value={period}
          onChange={setPeriod}
          size="sm"
          testIdPrefix="export-period"
        />
        <SegmentedControl
          kind="radio"
          ariaLabel={t('export.separator')}
          options={[
            { value: 'semicolon' as const, label: t('export.semicolon') },
            { value: 'comma' as const, label: t('export.comma') },
          ]}
          value={sep}
          onChange={setSep}
          size="sm"
          testIdPrefix="export-sep"
        />
        <ul className="divide-y divide-divider">
          {EXPORT_DOMAINS.map((d) => (
            <li key={d} className="flex min-h-touch-lg items-center justify-between gap-3">
              <span className="font-medium">{t(`domains.${d}`)}</span>
              <Button
                variant="secondary"
                icon={<IconShare size={20} />}
                loading={busy === d}
                disabled={busy !== null && busy !== d}
                onClick={() => void download(d)}
                aria-label={t('export.downloadAria', { domain: t(`domains.${d}`) })}
                data-testid={`export-${d}`}
              >
                {t('export.download')}
              </Button>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted">{t('export.reauth')}</p>
      </div>
    </Card>
  );
}

interface Prepared {
  request: ImportRequest;
  fileName: string;
  size: number;
}

function ImportCard() {
  const { t } = useTranslation('health');
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<Source>('csv');
  const [kind, setKind] = useState<ImportKind>('weights');
  const [appleFrom, setAppleFrom] = useState(() => addDaysISO(todayISO(), -365));
  const [mode, setMode] = useState<ImportMode>('skip');
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const previewMut = useImportPreview();
  const commit = useCommitImport();

  const reset = () => {
    setPrepared(null);
    setPreview(null);
    setResult(null);
    setFileError(null);
    if (input.current) input.current.value = '';
  };

  const showFileError = (e: unknown) => {
    if (isApiError(e)) {
      const first = (e.details as { errors?: Parameters<typeof importErrorMessage>[0][] } | undefined)?.errors?.[0];
      setFileError(first ? importErrorMessage(first) : e.message);
    } else if (e instanceof AppleFileError) setFileError(t(`apple.errors.${e.code}`));
    else setFileError(errorMessage(e));
  };

  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    try {
      let request: ImportRequest;
      if (source === 'apple') {
        setReading(0);
        const data = await readAppleHealthFile(file, { from: appleFrom, onProgress: setReading });
        setReading(null);
        if (appleHealthIsEmpty(data)) return setFileError(t('apple.empty'));
        const content = appleHealthImportContent(data);
        if (new Blob([content]).size > IMPORT_MAX_BYTES) return setFileError(t('apple.tooMuch'));
        request = { source: 'json', content, origin: 'apple_health' };
      } else {
        if (file.size > IMPORT_MAX_BYTES) return setFileError(t('import.errors.tooLarge'));
        const content = await readTextFile(file);
        request = source === 'csv' ? { source: 'csv', kind, content } : { source, content };
      }
      setPrepared({ request, fileName: file.name, size: file.size });
      setPreview(await previewMut.mutateAsync(request));
    } catch (e) {
      setReading(null);
      showFileError(e);
    }
  };

  const doImport = () => {
    if (!prepared) return;
    commit.mutate(
      { ...prepared.request, mode },
      {
        onSuccess: (r) => {
          setResult(r);
          setPreview(null);
          toast.show(t('import.done', { count: r.imported + r.replaced }), { variant: 'success' });
        },
        onError: (e) => showFileError(e),
      },
    );
  };

  const total = preview?.counts.reduce((s, c) => s + (mode === 'replace' ? c.rows : c.new), 0) ?? 0;

  return (
    <Card title={t('import.title')} data-testid="import-card">
      <div className="flex flex-col gap-4">
        <SegmentedControl
          kind="radio"
          ariaLabel={t('import.source')}
          options={SOURCES.map((value) => ({ value, label: t(`import.sources.${value}`) }))}
          value={source}
          onChange={(v) => {
            setSource(v);
            reset();
          }}
          size="sm"
          testIdPrefix="import-source"
        />
        <p className="text-sm text-muted">{t(`import.help.${source}`)}</p>

        {source === 'csv' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="import-kind" className="text-sm font-medium text-muted">
              {t('import.kind')}
            </label>
            <select
              id="import-kind"
              className={SELECT_CLASS}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as ImportKind);
                reset();
              }}
              data-testid="import-kind"
            >
              {IMPORT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`domains.${k}`)}
                </option>
              ))}
            </select>
          </div>
        )}
        {source === 'apple' && (
          <Input
            label={t('apple.from')}
            hint={t('apple.fromHint')}
            type="date"
            value={appleFrom}
            max={todayISO()}
            onChange={(e) => setAppleFrom(e.target.value)}
            data-testid="apple-from"
          />
        )}

        <label className="flex min-h-touch-lg cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border bg-surface2 px-4 font-semibold focus-within:border-accent">
          <IconFile size={22} />
          <span>{t('import.choose')}</span>
          <input
            ref={input}
            type="file"
            className="sr-only"
            accept={source === 'apple' ? '.zip,.xml,application/zip,text/xml' : source === 'json' ? '.json,application/json' : '.csv,text/csv,text/plain'}
            onChange={(e) => void onFile(e.target.files?.[0])}
            data-testid="import-file"
          />
        </label>
        <p className="text-xs text-muted">{t('import.limits')}</p>

        {reading !== null && (
          <p role="status" className="text-sm">
            {t('apple.reading', { percent: formatNumber(reading * 100, 0) })}
          </p>
        )}
        {previewMut.isPending && (
          <p role="status" className="text-sm">
            {t('import.analysing')}
          </p>
        )}
        {fileError && (
          <p role="alert" className="text-sm font-medium text-danger" data-testid="import-error">
            {fileError}
          </p>
        )}

        {preview && prepared && (
          <PreviewView preview={preview} fileName={prepared.fileName} size={prepared.size} />
        )}

        {preview && preview.counts.some((c) => c.rows > 0) && (
          <div className="flex flex-col gap-3 border-t border-divider pt-4">
            <SegmentedControl
              kind="radio"
              ariaLabel={t('import.duplicates')}
              options={[
                { value: 'skip' as const, label: t('import.modes.skip') },
                { value: 'replace' as const, label: t('import.modes.replace') },
              ]}
              value={mode}
              onChange={setMode}
              size="sm"
              testIdPrefix="import-mode"
            />
            <p className="text-xs text-muted">{t(`import.modeHelp.${mode}`)}</p>
            <Button size="lg" block loading={commit.isPending} disabled={total === 0} onClick={doImport} data-testid="import-commit">
              {t('import.commit', { count: total })}
            </Button>
          </div>
        )}

        {result && (
          <div role="status" className="rounded-xl border border-accent/40 bg-accent/10 p-3 text-sm" data-testid="import-result">
            <p className="font-semibold">{t('import.resultTitle')}</p>
            <p className="tabular-nums">
              {t('import.result', { imported: result.imported, replaced: result.replaced, skipped: result.skipped, errors: result.errors })}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}

function PreviewView({ preview, fileName, size }: { preview: ImportPreview; fileName: string; size: number }) {
  const { t } = useTranslation('health');
  const sampleKeys = preview.sample.length ? Object.keys(preview.sample[0]!.values) : [];
  return (
    <div className="flex flex-col gap-3" data-testid="import-preview">
      <p className="text-sm text-muted">
        {t('import.file', { name: fileName, size: formatBytes(size) })}
        {preview.separator && ` · ${t('import.separator', { sep: preview.separator === '\t' ? '⇥' : preview.separator })}`}
      </p>
      <table className="w-full text-sm tabular-nums">
        <thead>
          <tr className="text-start text-muted">
            <th className="py-1 text-start font-medium">{t('import.kindCol')}</th>
            <th className="py-1 text-end font-medium">{t('import.rows')}</th>
            <th className="py-1 text-end font-medium">{t('import.new')}</th>
            <th className="py-1 text-end font-medium">{t('import.dupes')}</th>
          </tr>
        </thead>
        <tbody>
          {preview.counts.map((c) => (
            <tr key={c.kind} className="border-t border-divider" data-testid={`import-count-${c.kind}`}>
              <td className="py-1.5">{t(`domains.${c.kind}`)}</td>
              <td className="py-1.5 text-end">{formatNumber(c.rows, 0)}</td>
              <td className="py-1.5 text-end font-semibold">{formatNumber(c.new, 0)}</td>
              <td className="py-1.5 text-end">{formatNumber(c.duplicates, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {preview.sample.length > 0 && (
        <details className="rounded-xl bg-surface2 p-3">
          <summary className="flex min-h-touch cursor-pointer items-center font-semibold">{t('import.sample', { count: preview.sample.length })}</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr>
                  <th className="px-1 text-start">{t('import.line')}</th>
                  {sampleKeys.map((k) => (
                    <th key={k} className="px-1 text-start font-mono">
                      {k}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {preview.sample.map((s) => (
                  <tr key={`${s.kind}-${s.line}`} className={s.duplicate ? 'text-muted' : undefined}>
                    <td className="px-1">{s.line}</td>
                    {sampleKeys.map((k) => (
                      <td key={k} className="max-w-[10rem] truncate px-1">
                        {s.values[k] === null || s.values[k] === undefined ? '—' : String(s.values[k])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {preview.error_count > 0 && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3" data-testid="import-line-errors">
          <p className="font-semibold">{t('import.errorsTitle', { count: preview.error_count })}</p>
          <ul className="mt-1 max-h-60 overflow-y-auto text-sm">
            {preview.errors.map((e, i) => (
              <li key={`${e.line}-${i}`}>
                <span className="tabular-nums">{t('import.lineN', { line: e.line })}</span> {importErrorMessage(e)}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-muted">{t('import.errorsHint')}</p>
        </div>
      )}
    </div>
  );
}
