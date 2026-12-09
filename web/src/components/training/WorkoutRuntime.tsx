import { useTranslation } from 'react-i18next';
import { useCardioSync } from '../../api/cardio';
import { useEffect, useRef } from 'react';
import { Outlet } from 'react-router-dom';
import { fetchLast, toExerciseInfo, useResumePrompt } from '../../api/workouts';
import { api } from '../../api/client';
import type { Exercise } from '@shared/types';
import { formatTime } from '../../lib/format';
import { restTimer } from '../../lib/restTimer';
import { installAudioUnlock, playBeep } from '../../lib/sound';
import { useOnlineStatus } from '../../lib/useOnlineStatus';
import { useWorkoutStore, workoutStore } from '../../lib/workoutStore';
import { BottomSheet } from '../BottomSheet';
import { Button } from '../Button';
import { useToast } from '../Toast';

/** Au-delà de ce retard, la fin du repos n'est plus signalée par un son (la notification push s'en est chargée). */
const MAX_OVERDUE_MS = 10_000;

/** Surveille la fin du minuteur de repos (son + toast), où que l'on soit dans l'app. */
function useRestTimerCompletion() {
  const toast = useToast();
  const { t } = useTranslation('training');
  useEffect(() => {
    const check = () => {
      const done = restTimer.checkCompletion();
      if (!done || done.overdueMs > MAX_OVERDUE_MS) return;
      playBeep();
      toast.show(done.exerciseName ? t('runtime.restDoneFor', { name: done.exerciseName }) : t('runtime.restDone'), {
        variant: 'success',
      });
    };
    const id = setInterval(check, 500);
    const onVis = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [toast, t]);
}

/** Complète les noms / images / « dernière fois » manquants (séance reprise depuis le serveur, ajout hors ligne). */
function useExerciseBackfill() {
  const { active } = useWorkoutStore();
  const online = useOnlineStatus();
  const inFlight = useRef(new Set<string>());
  // Retour du réseau : on retente les exercices dont la récupération avait échoué.
  useEffect(() => {
    if (online) inFlight.current.clear();
  }, [online]);
  useEffect(() => {
    if (!active || !online) return;
    const ids = [...new Set(active.workout.sets.map((s) => s.exercise_id))];
    for (const id of ids) {
      if (inFlight.current.has(id)) continue;
      const needInfo = !active.exercises[id];
      const needLast = !(id in active.last);
      if (!needInfo && !needLast) continue;
      inFlight.current.add(id);
      void (async () => {
        const [info, last] = await Promise.all([
          needInfo ? api<Exercise>('GET', `/api/exercises/${encodeURIComponent(id)}`).then(toExerciseInfo, () => null) : null,
          needLast ? fetchLast(id) : undefined,
        ]);
        if (!info && last === undefined) return; // échec : retenté au retour du réseau
        workoutStore.patchMeta((s) => ({
          ...s,
          exercises: info ? { ...s.exercises, [id]: info } : s.exercises,
          last: last !== undefined ? { ...s.last, [id]: last } : s.last,
        }));
        if (info || !needInfo) inFlight.current.delete(id);
      })();
    }
  }, [active, online]);
}

function ResumeSheet() {
  const { t } = useTranslation(['training', 'common']);
  const { prompt, answer } = useResumePrompt();
  return (
    <BottomSheet
      open={prompt !== null}
      onClose={() => answer('cancel')}
      title={t('runtime.resumeTitle')}
      footer={
        <div className="flex flex-col gap-2 pb-3">
          <Button block size="lg" data-testid="resume-workout" onClick={() => answer('resume')}>
            {t('runtime.resume')}
          </Button>
          <Button variant="danger" block data-testid="replace-workout" onClick={() => answer('replace')}>
            {t('runtime.replace')}
          </Button>
          <Button variant="ghost" block onClick={() => answer('cancel')}>
            {t('common:actions.cancel')}
          </Button>
        </div>
      }
    >
      {prompt && (
        <p className="text-muted">
          {t('runtime.inProgress', { name: prompt.name, time: formatTime(prompt.startedAt) })}
        </p>
      )}
    </BottomSheet>
  );
}

/**
 * Infrastructure de la séance en cours (montée une fois sous la garde d'authentification) :
 * restauration IndexedDB + synchro, déblocage audio, fin du minuteur de repos, feuille de reprise.
 */
export function WorkoutRuntime() {
  useCardioSync(); // phase 18 : file hors ligne du cardio
  useEffect(() => {
    installAudioUnlock();
    void workoutStore.init();
  }, []);
  useRestTimerCompletion();
  useExerciseBackfill();
  return (
    <>
      <Outlet />
      <ResumeSheet />
    </>
  );
}
