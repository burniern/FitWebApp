import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { parseVoice, VOICE_MAX_LENGTH, type VoiceResult } from '@shared/voice';
import { useSavePreferences } from '../../api/preferences';
import { Button, Card, Input, PageHeader } from '../../components';
import { IconInfo } from '../../components/icons';
import { formatDurationText, formatKg, formatNumber, formatQuantity } from '../../lib/format';
import { mealLabel } from '../../lib/meals';
import { intlLocale, usePreferences } from '../../lib/preferences';
import { listenOnce, speechSupported } from '../../lib/speech';

/**
 * Saisie vocale (facultative) : dicter ou TAPER « 150 grammes de riz au dîner » ou « 3 séries de 10 pompes ».
 * Le texte est analysé sans IA, puis CONFIRMÉ avant tout ajout (choix de l'aliment ou de l'exercice).
 */
export function VoicePage() {
  const { t } = useTranslation('social');
  const prefs = usePreferences();
  const save = useSavePreferences();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [result, setResult] = useState<VoiceResult | null>(null);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const supported = speechSupported();
  useEffect(() => () => stopRef.current?.(), []);

  const analyse = (value: string) => setResult(parseVoice(value, prefs.locale, prefs.region));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (text.trim()) analyse(text);
  };
  const listen = () => {
    if (listening) {
      stopRef.current?.();
      return;
    }
    setMicError(null);
    setListening(true);
    const { stop } = listenOnce(intlLocale(prefs), {
      onText: (heard) => {
        const v = heard.slice(0, VOICE_MAX_LENGTH);
        setText(v);
        analyse(v);
      },
      onError: (code) => setMicError(code === 'not-allowed' || code === 'service-not-allowed' ? t('voice.micDenied') : t('voice.micError')),
      onEnd: () => setListening(false),
    });
    stopRef.current = stop;
  };

  const confirmFood = (r: Extract<VoiceResult, { kind: 'food' }>) => {
    const p = new URLSearchParams({ q: r.query });
    if (r.meal) p.set('repas', r.meal);
    if (r.unit !== 'piece') p.set('quantite', String(Math.round(r.quantity)));
    navigate(`/journal/ajouter?${p.toString()}`);
  };

  return (
    <>
      <PageHeader title={t('voice.title')} subtitle={t('voice.subtitle')} back />
      <div className="flex flex-col gap-4 pb-6">
        {!prefs.voice_input ? (
          <Card>
            <div className="flex gap-3">
              <IconInfo size={22} className="mt-0.5 shrink-0 text-accent" />
              <div className="flex flex-col gap-2">
                <h2 className="font-semibold">{t('voice.warningTitle')}</h2>
                <p>{t('voice.warning')}</p>
                <p className="text-sm text-muted">{t('voice.warningKeyboard')}</p>
                <Button onClick={() => save.mutate({ voice_input: true })} loading={save.isPending} data-testid="voice-enable">
                  {t('voice.enable')}
                </Button>
              </div>
            </div>
          </Card>
        ) : supported ? (
          <Card>
            <p className="mb-3 text-sm text-muted">{t('voice.reminder')}</p>
            <Button block size="lg" variant={listening ? 'danger' : 'primary'} onClick={listen} aria-pressed={listening} data-testid="voice-mic">
              {listening ? t('voice.stop') : t('voice.speak')}
            </Button>
            <p aria-live="polite" className="mt-2 text-sm">
              {listening ? t('voice.listening') : micError}
            </p>
            <Button variant="ghost" className="mt-1" onClick={() => save.mutate({ voice_input: false })} data-testid="voice-disable">
              {t('voice.disable')}
            </Button>
          </Card>
        ) : (
          <p className="rounded-xl bg-surface2 px-3 py-2" data-testid="voice-unsupported">
            {t('voice.unsupported')}
          </p>
        )}

        <Card title={t('voice.typeTitle')}>
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Input
              label={t('voice.label')}
              hint={t('voice.examples')}
              value={text}
              maxLength={VOICE_MAX_LENGTH}
              onChange={(e) => {
                setText(e.target.value);
                setResult(null);
              }}
              data-testid="voice-text"
            />
            <Button type="submit" variant="secondary" disabled={!text.trim()} data-testid="voice-analyse">
              {t('voice.analyse')}
            </Button>
          </form>
        </Card>

        <div aria-live="polite">{result && <ResultCard result={result} onFood={confirmFood} onExercise={(q) => navigate(`/entrainement/exercices?q=${encodeURIComponent(q)}`)} />}</div>
      </div>
    </>
  );
}

function ResultCard({
  result,
  onFood,
  onExercise,
}: {
  result: VoiceResult;
  onFood: (r: Extract<VoiceResult, { kind: 'food' }>) => void;
  onExercise: (query: string) => void;
}) {
  const { t } = useTranslation('social');
  if (result.kind === 'unknown') {
    return (
      <Card data-testid="voice-result-unknown">
        <p className="font-semibold">{t('voice.unknown')}</p>
        <p className="text-sm text-muted">{t('voice.examples')}</p>
      </Card>
    );
  }
  if (result.kind === 'food') {
    const amount =
      result.unit === 'g'
        ? formatQuantity('mass', result.quantity, 0)
        : result.unit === 'ml'
          ? formatQuantity('volume', result.quantity)
          : t('shopping.pieces', { count: result.quantity, value: formatNumber(result.quantity, 1) });
    return (
      <Card title={t('voice.understood')} data-testid="voice-result-food">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-muted">{t('voice.food')}</dt>
          <dd className="font-semibold" data-testid="voice-food-query">
            {result.query}
          </dd>
          <dt className="text-muted">{t('voice.quantity')}</dt>
          <dd className="tabular-nums" data-testid="voice-food-quantity">
            {amount}
          </dd>
          {result.meal && (
            <>
              <dt className="text-muted">{t('voice.meal')}</dt>
              <dd data-testid="voice-food-meal">{mealLabel(result.meal)}</dd>
            </>
          )}
        </dl>
        <p className="mt-3 text-sm text-muted">{t('voice.confirmHint')}</p>
        <Button className="mt-3" block onClick={() => onFood(result)} data-testid="voice-confirm">
          {t('voice.confirmFood')}
        </Button>
      </Card>
    );
  }
  return (
    <Card title={t('voice.understood')} data-testid="voice-result-exercise">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <dt className="text-muted">{t('voice.exercise')}</dt>
        <dd className="font-semibold" data-testid="voice-exercise-query">
          {result.query}
        </dd>
        <dt className="text-muted">{t('voice.sets')}</dt>
        <dd className="tabular-nums" data-testid="voice-exercise-sets">
          {result.reps !== null
            ? t('voice.setsReps', { sets: result.sets, reps: result.reps })
            : result.duration_s !== null
              ? t('voice.setsDuration', { sets: result.sets, duration: formatDurationText(result.duration_s) })
              : formatNumber(result.sets, 0)}
        </dd>
        {result.weight_kg !== null && (
          <>
            <dt className="text-muted">{t('voice.load')}</dt>
            <dd className="tabular-nums">{formatKg(result.weight_kg)}</dd>
          </>
        )}
      </dl>
      <p className="mt-3 text-sm text-muted">{t('voice.exerciseHint')}</p>
      <Button className="mt-3" block onClick={() => onExercise(result.query)} data-testid="voice-confirm">
        {t('voice.confirmExercise')}
      </Button>
    </Card>
  );
}
