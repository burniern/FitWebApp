import { useState, type FormEvent } from 'react';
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

export const PROBLEM_MESSAGES: Record<ScannerProblem, string> = {
  denied:
    'Accès à la caméra refusé. Sur iPhone : Réglages › Safari › Caméra › « Autoriser » (ou « Demander »), puis rouvrez cet onglet. Vous pouvez aussi saisir le code ci-dessous.',
  insecure:
    'La caméra n’est disponible que si l’application est ouverte en HTTPS (adresse https://…ts.net). Saisissez le code ci-dessous en attendant.',
  'no-camera': 'Aucune caméra disponible sur cet appareil. Saisissez le code-barres ci-dessous.',
  error: 'Impossible d’ouvrir la caméra. Fermez les autres applications qui l’utilisent, ou saisissez le code ci-dessous.',
};

interface ScanTabProps {
  ctx: AddContext;
  onCreate: (barcode: string) => void;
}

export function ScanTab({ ctx, onCreate }: ScanTabProps) {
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
          message: 'Open Food Facts est injoignable pour le moment. Réessayez plus tard ou saisissez l’aliment manuellement.',
        });
      } else if (isApiError(e) && e.code === 'NETWORK') {
        setState({ kind: 'error', code, message: 'Pas de connexion réseau : impossible de rechercher ce code-barres.' });
      } else setState({ kind: 'error', code, message: errorMessage(e) });
    }
  };

  const submitManual = (e: FormEvent) => {
    e.preventDefault();
    const code = manual.replace(/\s/g, '');
    if (!BARCODE_RE.test(code)) {
      setManualError('Code-barres invalide : 8 à 14 chiffres.');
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
              {PROBLEM_MESSAGES[problem]}
            </p>
            <Button variant="secondary" block onClick={() => setProblem(null)}>
              Réessayer la caméra
            </Button>
          </div>
        ) : (
          <BarcodeScanner onDetected={(code) => void lookup(code)} onProblem={setProblem} />
        ))}

      {state.kind === 'looking' && (
        <div className="flex flex-col items-center gap-3 py-10 text-muted" role="status">
          <Spinner size={32} className="text-accent" />
          Recherche du code {state.code}…
        </div>
      )}

      {state.kind === 'notfound' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-border/60 bg-surface p-4" data-testid="scan-notfound">
          <p className="font-semibold">Produit introuvable</p>
          <p className="text-sm text-muted">
            Le code {state.code} n’est ni dans votre base ni sur Open Food Facts. Créez l’aliment à partir de l’étiquette
            nutritionnelle : il sera reconnu au prochain scan.
          </p>
          <Button block onClick={() => onCreate(state.code)} data-testid="scan-create">
            Créer cet aliment
          </Button>
          <Button variant="secondary" block onClick={rescan}>
            Scanner un autre code
          </Button>
        </div>
      )}

      {state.kind === 'error' && (
        <div className="flex flex-col gap-3 rounded-2xl border border-danger/40 bg-surface p-4" role="alert" data-testid="scan-error">
          <p className="text-sm">{state.message}</p>
          <Button variant="secondary" block onClick={() => void lookup(state.code)}>
            Réessayer
          </Button>
          <Button variant="secondary" block onClick={() => onCreate(state.code)} data-testid="scan-error-create">
            Saisir l’aliment manuellement
          </Button>
          <Button variant="ghost" block onClick={rescan}>
            Scanner un autre code
          </Button>
        </div>
      )}

      {state.kind === 'found' && (
        <Button variant="secondary" block onClick={rescan}>
          Scanner un autre code
        </Button>
      )}

      <form onSubmit={submitManual} className="flex flex-col gap-2" noValidate>
        <div className="flex items-end gap-2">
          <Input
            className="flex-1"
            label="Ou saisissez le code-barres"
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
            Chercher
          </Button>
        </div>
      </form>

      <QuantitySheet
        food={state.kind === 'found' ? state.food : null}
        date={ctx.date}
        meal={ctx.meal}
        origin={state.kind === 'found' ? originForFood(state.food, 'barcode') : 'barcode'}
        onClose={rescan}
        onAdded={(entry) => ctx.done(`« ${entry.name} » ajouté ${toMealLabel(ctx.meal)}.`)}
      />
    </div>
  );
}
