import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { Program } from '@shared/types';
import { SESSION_PATH } from '../api/workouts';
import { useExerciseMap, usePrograms, useTemplates } from '../api/training';
import { useGymLocations } from '../api/coach';
import { defaultLocation } from '../lib/coach';
import { BottomSheet, Button, Card, EmptyState, ErrorState, PageHeader, useWideLayout } from '../components';
import { IconChevronRight, IconPlus, IconProgress, IconSparkle, IconTraining } from '../components/icons';
import i18n from '../i18n';
import { formatTime } from '../lib/format';
import { useWorkoutStore } from '../lib/workoutStore';
import { PrescriptionList } from './training/hub/ProgramDayList';
import { useHubStart } from './training/hub/start';
import { Badge, LinkButton, LoadingBlock } from './training/hub/ui';

/** Intervalle de rafraîchissement de la durée écoulée de la carte « Reprendre ». */
export const RESUME_REFRESH_MS = 30_000;

/** Heure courante rafraîchie toutes les `intervalMs` (et au retour au premier plan) tant que `enabled`. */
function useNow(enabled: boolean, intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const refresh = () => setNow(Date.now());
    refresh();
    const id = setInterval(refresh, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, intervalMs]);
  return now;
}

/** Durée écoulée à la minute (rafraîchie toutes les 30 s) : « 0 min », « 42 min », « 1 h 05 ». */
export function formatElapsedMinutes(totalSeconds: number): string {
  const min = Math.floor(Math.max(0, totalSeconds) / 60);
  const h = Math.floor(min / 60);
  return h > 0 ? i18n.t('training:elapsed.hours', { h, m: String(min % 60).padStart(2, '0') }) : i18n.t('training:elapsed.minutes', { m: min });
}

function ActiveWorkoutCard() {
  const { t } = useTranslation(['training', 'common']);
  const { active } = useWorkoutStore();
  const now = useNow(active !== null, RESUME_REFRESH_MS);
  if (!active) return null;
  const w = active.workout;
  const done = w.sets.filter((s) => s.done).length;
  const elapsed = Math.max(0, (now - Date.parse(w.started_at)) / 1000);
  return (
    <section className="rounded-2xl border-2 border-accent/60 bg-accent/10 p-4 lg:col-span-2">
      <p className="text-sm font-semibold uppercase tracking-wide text-accent">{t('hub.inProgress')}</p>
      <p className="mt-1 break-words text-xl font-bold">{w.name}</p>
      <p className="text-sm tabular-nums text-muted" data-testid="training-resume-elapsed">
        {t('hub.resumeMeta', { time: formatTime(w.started_at), elapsed: formatElapsedMinutes(elapsed), sets: t('hub.setsDone', { count: done }) })}
      </p>
      <LinkButton to={SESSION_PATH} variant="primary" className="mt-3 min-h-touch-lg w-full text-lg" data-testid="training-resume">
        <IconTraining size={22} />
        {t('hub.resume')}
      </LinkButton>
    </section>
  );
}

function ActiveProgramCard({ program }: { program: Program }) {
  const { t } = useTranslation(['training', 'common']);
  const index = program.days.length ? program.next_day_index % program.days.length : 0;
  const day = program.days[index];
  const map = useExerciseMap(day?.exercises.map((e) => e.exercise_id) ?? []);
  const { start, pendingKey } = useHubStart();

  return (
    <Card data-testid="training-active-program">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">{t('hub.activeProgram')}</p>
          <Link to={`/entrainement/programmes/${program.id}`} className="block break-words text-lg font-bold">
            {program.name}
          </Link>
        </div>
        <Badge tone="accent">{t('hub.dayOf', { n: index + 1, count: program.days.length })}</Badge>
      </div>
      {day ? (
        <>
          <p className="mb-2 font-semibold">{t('hub.nextSession', { name: day.name })}</p>
          <PrescriptionList exercises={day.exercises} groups={day.groups} map={map} compact />
          <Button
            size="lg"
            block
            className="mt-4"
            icon={<IconTraining size={22} />}
            loading={pendingKey !== null}
            data-testid="training-start-program-day"
            aria-label={t('hub.startNamed', { name: day.name })}
            onClick={() =>
              start({
                kind: 'program',
                program,
                dayIndex: index,
                exercises: day.exercises.flatMap((e) => {
                  const ex = map.get(e.exercise_id);
                  return ex ? [ex] : [];
                }),
              })
            }
          >
            {t('hub.startThis')}
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted">{t('hub.noDays')}</p>
      )}
    </Card>
  );
}

function TemplatePickerSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation(['training', 'common']);
  const templates = useTemplates();
  const { start, pendingKey } = useHubStart();
  return (
    <BottomSheet open={open} onClose={onClose} title={t('hub.fromTemplate')}>
      {templates.isPending ? (
        <LoadingBlock />
      ) : templates.isError ? (
        <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
      ) : templates.data.length === 0 ? (
        <EmptyState
          title={t('templates.emptyTitle')}
          description={t('hub.templatesEmptyText')}
          action={
            <LinkButton to="/entrainement/modeles/nouveau" variant="primary" className="w-full">
              {t('hub.createTemplate')}
            </LinkButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2 pb-2">
          {templates.data.map((tpl) => (
            <li key={tpl.id}>
              <button
                type="button"
                data-testid="training-template-option"
                disabled={pendingKey !== null}
                onClick={() => start({ kind: 'template', template: tpl })}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-xl border border-divider bg-surface2 px-4 py-2 text-start active:bg-border disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{tpl.name}</span>
                  <span className="text-sm text-muted">{t('hub.exerciseCount', { count: tpl.exercises.length })}</span>
                </span>
                <IconChevronRight size={20} className="text-muted rtl:rotate-180" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </BottomSheet>
  );
}

/** Carte « Mon matériel » : lieu par défaut, nombre d'équipements, lien de configuration. */
function GearCard() {
  const { t } = useTranslation(['training', 'common']);
  const locations = useGymLocations();
  const loc = defaultLocation(locations.data);
  const count = loc?.equipment.length ?? 0;
  return (
    <Link
      to="/profil/materiel"
      data-testid="training-gear"
      className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-divider bg-surface px-4 py-3 active:bg-surface2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{t('hub.gear')}</span>
        <span className="block text-sm text-muted">
          {locations.isPending
            ? t('common:loading')
            : locations.isError
              ? t('hub.gearUnavailable')
              : loc
                ? count > 0
                  ? t('hub.gearSummary', { name: loc.name, count })
                  : t('hub.gearNotConfigured', { name: loc.name })
                : t('hub.gearToConfigure')}
        </span>
      </span>
      <span className="text-sm font-semibold text-accent">{count > 0 ? t('hub.edit') : t('hub.configure')}</span>
      <IconChevronRight size={20} className="shrink-0 text-muted" />
    </Link>
  );
}

/** « Je fais ma séance » : séance libre, depuis un modèle, ou jour du programme actif. */
function OwnSessionSheet({ open, onClose, onTemplates, program }: { open: boolean; onClose: () => void; onTemplates: () => void; program: Program | null }) {
  const { t } = useTranslation(['training', 'common']);
  const { start, pendingKey } = useHubStart();
  const index = program && program.days.length ? program.next_day_index % program.days.length : 0;
  const day = program?.days[index];
  return (
    <BottomSheet open={open} onClose={onClose} title={t('hub.own')}>
      <div className="flex flex-col gap-2 pb-2">
        <p className="text-sm text-muted">{t('hub.ownHint')}</p>
        <Button
          variant="secondary"
          size="lg"
          block
          icon={<IconPlus size={20} />}
          loading={pendingKey === 'empty'}
          onClick={() => start({ kind: 'empty' })}
          data-testid="training-start-empty"
        >
          {t('hub.freeSession')}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          block
          onClick={() => {
            onClose();
            onTemplates();
          }}
          data-testid="training-start-template"
        >
          {t('hub.fromTemplate')}
        </Button>
        {program && day && (
          <Button
            variant="secondary"
            size="lg"
            block
            loading={pendingKey !== null && pendingKey.startsWith('program')}
            onClick={() => start({ kind: 'program', program, dayIndex: index })}
            data-testid="own-start-program-day"
          >
            {day.name}
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}

function NavRow({ to, title, description, icon, testId }: { to: string; title: string; description: string; icon: ReactNode; testId: string }) {
  return (
    <li>
      <Link to={to} data-testid={testId} className="flex min-h-[64px] items-center gap-3 px-4 py-3 active:bg-surface2">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-surface2 text-accent">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block text-sm text-muted">{description}</span>
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/** `/entrainement` : hub (reprise, programme actif, démarrage libre / modèle, accès aux sections). */
export function TrainingPage() {
  const { t } = useTranslation(['training', 'common']);
  const programs = usePrograms();
  const active = programs.data?.find((p) => p.active) ?? null;
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);
  // Tablette / PC : deux colonnes (démarrer à gauche, programme et sections à droite).
  useWideLayout();

  return (
    <>
      <PageHeader title={t('hub.title')} />
      <div className="grid grid-cols-1 gap-4 pb-4 lg:grid-cols-2 lg:items-start">
        <ActiveWorkoutCard />

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-3">
            <LinkButton to="/entrainement/coach" variant="primary" className="min-h-[72px] w-full text-lg" data-testid="coach-propose">
              <IconSparkle size={24} />
              {t('hub.coachPropose')}
            </LinkButton>
            <Button variant="secondary" size="lg" block className="min-h-[72px]" icon={<IconTraining size={24} />} onClick={() => setOwnOpen(true)} data-testid="coach-own-session">
              {t('hub.own')}
            </Button>
            <LinkButton to="/entrainement/cardio/nouveau" className="min-h-[72px] w-full text-lg" data-testid="training-cardio-add">
              <IconPlus size={24} />
              {t('hub.cardioAdd')}
            </LinkButton>
          </div>

          <GearCard />

          {programs.isPending ? (
            <LoadingBlock />
          ) : programs.isError ? (
            <Card>
              <ErrorState error={programs.error} onRetry={() => void programs.refetch()} title={t('hub.programsUnavailable')} />
            </Card>
          ) : active ? (
            <ActiveProgramCard program={active} />
          ) : (
            <Card>
              <p className="font-semibold">{t('hub.noProgram')}</p>
              <p className="mb-3 text-sm text-muted">{t('hub.noProgramText')}</p>
              <LinkButton to="/entrainement/programmes" className="w-full">
                {t('hub.chooseProgram')}
              </LinkButton>
            </Card>
          )}
        </div>

        <ul className="divide-y divide-divider overflow-hidden rounded-2xl border border-divider bg-surface">
          <NavRow
            to="/entrainement/programmes"
            title={t('programs.title')}
            description={t('hub.navProgramsText')}
            icon={<IconTraining size={20} />}
            testId="training-nav-programs"
          />
          <NavRow
            to="/entrainement/modeles"
            title={t('templates.title')}
            description={t('hub.navTemplatesText')}
            icon={<IconPlus size={20} />}
            testId="training-nav-templates"
          />
          <NavRow
            to="/entrainement/exercices"
            title={t('exercises.title')}
            description={t('hub.navExercisesText')}
            icon={<IconProgress size={20} />}
            testId="training-nav-exercises"
          />
          <NavRow
            to="/entrainement/cardio"
            title={t('cardio.title')}
            description={t('hub.navCardioText')}
            icon={<IconProgress size={20} />}
            testId="training-nav-cardio"
          />
          <NavRow
            to="/entrainement/historique"
            title={t('history.title')}
            description={t('hub.navHistoryText')}
            icon={<IconChevronRight size={20} />}
            testId="training-nav-history"
          />
        </ul>
      </div>
      <OwnSessionSheet open={ownOpen} onClose={() => setOwnOpen(false)} onTemplates={() => setTemplatesOpen(true)} program={active} />
      <TemplatePickerSheet open={templatesOpen} onClose={() => setTemplatesOpen(false)} />
    </>
  );
}
