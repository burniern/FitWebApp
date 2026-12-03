import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../i18n';
import type { Food } from '@shared/types';
import { fetchBarcode } from '../../api/foods';
import { errorMessage, isApiError } from '../../api/client';
import { Button, Input, Spinner } from '../../components';
import { BarcodeScanner, QuantitySheet, type ScannerProblem } from '../../components/food';
import { originForFood, toMealLabel } from '../../lib/nutrition';
import type { AddContext } from './AddFoodPage';

const BARCODE_RE = /^\d{8,14}$/;

type State =
  | { kind: 'scanning' }
  | { kind: 'looking'; code: string }
  | { kind: 'found'; food: Food }
  | { kind: 'notfound'; code: string }
  | { kind: 'error'; code: string; message: string };

/** Message (langue courante) quand la caméra ne peut pas être utilisée ; la saisie du code reste possible. */
export function problemMessage(problem: ScannerProblem): string {
  return i18n.t(`journal:scan.problems.${problem}`);
}

interface ScanTabProps {
  ctx: AddContext;
  onCreate: (barcode: string) => void;
}

export function ScanTab({ ctx, onCreate }: ScanTabProps) {
  const { t } = useTranslation('journal');
  const [state, setState] = useState<State>({ kind: 'scanning' });
  const [problem, setProblem] = useState<ScannerProblem | null>(null);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);

  const lookup = async (raw: string) => {
    const code = raw.replace(/\s/g, '');
    setState({ kind: 'looking', code });
    try {
      const food = await fetchBarcode(code);
      setState({ kind: 'found', food });
    } catch (e) {
      if (isApiError(e) && e.status === 404) setState({ kind: 'notfound', code });
      else if (isApiError(e) && (e.status === 503 || e.code === 'UPSTREAM_UNAVAILABLE')) {
        setState({
          kind: 'error',
          code,
          message: t('scan.upstream'),
        });
      } else if (isApiError(e) && e.code === 'NETWORK') {
        setState({ kind: 'error', code, message: t('scan.offline') });
      } else setState({ kind: 'error', code, message: errorMessage(e) });
    }
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const code = manual.replace(/\s/g, '');
    if (!BARCODE_RE.test(code)) {
      setManualError(t('scan.invalid'));
      return;
    }
    setManualError(null);
    void lookup(code);
  };

  const rescan = () => setState({ kind: 'scanning' });

  return (
    <div className="flex flex-col gap-4">
      {state.kind === 'scanning' &&
        (problem ? (
          <div className="flex flex-col gap-3 rounded-xl border border-carbs/30 bg-carbs/10 p-4">
            <p role="alert" data-testid="scan-problem" className="text-sm">
              {problemMessage(problem)}
            </p>
            <Button variant="secondary" block onClick={() => setProblem(null)}>
              {t('scan.retryCamera')}
            </Button>
          </div>
        ) : (
          <BarcodeScanner onDetected={(code) => void lookup(code)} onProblem={setProblem} />
        ))}

      {state.kind === 'looking' && (
        <div className="flex flex-col items-center gap-3 py-10 text-muted" role="status">
          <Spinner size={32} className="text-accent" />
          {t('scan.looking', { code: state.code })}
        </div>
      )}

      {state.kind === 'notfound' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-divider bg-surface p-4" data-testid="scan-notfound">
          <p className="font-semibold">{t('scan.notFoundTitle')}</p>
          <p className="text-sm text-muted">{t('scan.notFoundText', { code: state.code })}</p>
          <Button block onClick={() => onCreate(state.code)} data-testid="scan-create">
            {t('scan.create')}
          </Button>
          <Button variant="secondary" block onClick={rescan}>
            {t('scan.another')}
          </Button>
        </div>
      )}

      {state.kind === 'error' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-danger/40 bg-surface p-4" role="alert" data-testid="scan-error">
          <p className="text-sm">{state.message}</p>
          <Button variant="secondary" block onClick={() => void lookup(state.code)}>
            {t('scan.retry')}
          </Button>
          <Button variant="secondary" block onClick={() => onCreate(state.code)} data-testid="scan-error-create">
            {t('scan.manual')}
          </Button>
          <Button variant="ghost" block onClick={rescan}>
            {t('scan.another')}
          </Button>
        </div>
      )}

      {state.kind === 'found' && (
        <Button variant="secondary" block onClick={rescan}>
          {t('scan.another')}
        </Button>
      )}

      <form onSubmit={submitManual} className="flex flex-col gap-2" noValidate>
        <div className="flex items-end gap-2">
          <Input
            className="flex-1"
            label={t('scan.manualLabel')}
            inputMode="numeric"
            autoComplete="off"
            enterKeyHint="search"
            placeholder="7610000000000"
            value={manual}
            onChange={(e) => setManual(e.target.value.replace(/[^\d\s]/g, ''))}
            error={manualError}
            data-testid="barcode-manual-input"
          />
          <Button type="submit" variant="secondary" data-testid="barcode-manual-submit" className={manualError ? 'mb-7' : ''}>
            {t('scan.search')}
          </Button>
        </div>
      </form>

      <QuantitySheet
        food={state.kind === 'found' ? state.food : null}
        date={ctx.date}
        meal={ctx.meal}
        origin={state.kind === 'found' ? originForFood(state.food, 'barcode') : 'barcode'}
        onClose={rescan}
        onAdded={(entry) => ctx.done(t('add.added', { name: entry.name, into: toMealLabel(ctx.meal) }))}
      />
    </div>
  );
}
