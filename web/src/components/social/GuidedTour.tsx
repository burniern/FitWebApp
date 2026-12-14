import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useSavePreferences } from '../../api/preferences';
import { usePreferences } from '../../lib/preferences';
import { Button } from '../Button';
import { ResponsiveDialog } from '../ResponsiveDialog';
import { IconJournal, IconProfile, IconProgress, IconToday, IconTraining } from '../icons';

const STEPS = [
  { key: 'today', Icon: IconToday },
  { key: 'journal', Icon: IconJournal },
  { key: 'training', Icon: IconTraining },
  { key: 'progress', Icon: IconProgress },
  { key: 'profile', Icon: IconProfile },
] as const;

/** État de navigation qui ouvre la visite : `true` après l'accueil (si jamais vue), `'relaunch'` depuis le Profil. */
export type TourState = { tour?: boolean | 'relaunch' } | null;

/**
 * Visite guidée (phase 22) : 5 étapes courtes, « Passer » à tout moment, relançable depuis le Profil.
 * Fenêtre accessible (focus piégé, Échap), sans animation propre (le mouvement réduit est respecté par la fenêtre).
 */
export function GuidedTour() {
  const { t } = useTranslation('social');
  const location = useLocation();
  const navigate = useNavigate();
  const prefs = usePreferences();
  const save = useSavePreferences();
  const state = location.state as TourState;
  const wanted = state?.tour === 'relaunch' || (state?.tour === true && !prefs.tour_done);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (wanted) {
      setStep(0);
      setOpen(true);
      // L'état est consommé : un rechargement ne rouvre pas la visite.
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [wanted, navigate, location.pathname, location.search]);

  const close = () => {
    setOpen(false);
    if (!prefs.tour_done) save.mutate({ tour_done: true });
  };
  const s = STEPS[step]!;
  const last = step === STEPS.length - 1;
  return (
    <ResponsiveDialog
      open={open}
      onClose={close}
      title={t('tour.title', { step: step + 1, total: STEPS.length })}
      footer={
        <div className="flex flex-wrap gap-3 pb-3">
          <Button variant="ghost" onClick={close} data-testid="tour-skip">
            {t('tour.skip')}
          </Button>
          <div className="flex flex-1 justify-end gap-3">
            {step > 0 && (
              <Button variant="secondary" onClick={() => setStep(step - 1)}>
                {t('tour.previous')}
              </Button>
            )}
            <Button onClick={() => (last ? close() : setStep(step + 1))} data-testid={last ? 'tour-finish' : 'tour-next'}>
              {last ? t('tour.finish') : t('tour.next')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col items-center gap-3 py-2 text-center" data-testid="guided-tour" data-step={step}>
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent/15 text-accent">
          <s.Icon size={32} />
        </span>
        <h3 className="text-xl font-bold">{t(`tour.steps.${s.key}.title`)}</h3>
        <p className="text-lg">{t(`tour.steps.${s.key}.text`)}</p>
        {last && <p className="text-sm text-muted">{t('tour.relaunch')}</p>}
      </div>
    </ResponsiveDialog>
  );
}
