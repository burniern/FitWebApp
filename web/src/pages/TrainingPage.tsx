import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { Program } from '@shared/types';
import { SESSION_PATH } from '../api/workouts';
import { useExerciseMap, usePrograms, useTemplates } from '../api/training';
import { useGymLocations } from '../api/coach';
import { defaultLocation } from '../lib/coach';
import { BottomSheet, Button, Card, EmptyState, ErrorState, PageHeader } from '../components';
import { IconChevronRight, IconPlus, IconProgress, IconSparkle, IconTraining } from '../components/icons';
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
  return h > 0 ? `${h} h ${String(min % 60).padStart(2, '0')}` : `${min} min`;
}

function ActiveWorkoutCard() {
  const { active } = useWorkoutStore();
  const now = useNow(active !== null, RESUME_REFRESH_MS);
  if (!active) return null;
  const w = active.workout;
  const done = w.sets.filter((s) => s.done).length;
  const elapsed = Math.max(0, (now - Date.parse(w.started_at)) / 1000);
  return (
    <section className="rounded-2xl border-2 border-accent/60 bg-accent/10 p-4">
      <p className="text-sm font-semibold uppercase tracking-wide text-accent">Séance en cours</p>
      <p className="mt-1 text-xl font-bold">{w.name}</p>
      <p className="text-sm tabular-nums text-muted" data-testid="training-resume-elapsed">
        Depuis {formatTime(w.started_at)} · {formatElapsedMinutes(elapsed)} · {done} série{done > 1 ? 's' : ''} faite{done > 1 ? 's' : ''}
      </p>
      <LinkButton to={SESSION_PATH} variant="primary" className="mt-3 min-h-[56px] w-full text-lg" data-testid="training-resume">
        <IconTraining size={22} />
        Reprendre la séance
      </LinkButton>
    </section>
  );
}

function ActiveProgramCard({ program }: { program: Program }) {
  const index = program.days.length ? program.next_day_index % program.days.length : 0;
  const day = program.days[index];
  const map = useExerciseMap(day?.exercises.map((e) => e.exercise_id) ?? []);
  const { start, pendingKey } = useHubStart();

  return (
    <Card data-testid="training-active-program">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-muted">Programme actif</p>
          <Link to={`/entrainement/programmes/${program.id}`} className="block truncate text-lg font-bold">
            {program.name}
          </Link>
        </div>
        <Badge tone="accent">
          Jour {index + 1}/{program.days.length}
        </Badge>
      </div>
      {day ? (
        <>
          <p className="mb-2 font-semibold">Prochaine séance : {day.name}</p>
          <PrescriptionList exercises={day.exercises} map={map} compact />
          <Button
            size="lg"
            block
            className="mt-4"
            icon={<IconTraining size={22} />}
            loading={pendingKey !== null}
            data-testid="training-start-program-day"
            aria-label={`Démarrer ${day.name}`}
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
            Démarrer cette séance
          </Button>
        </>
      ) : (
        <p className="text-sm text-muted">Ce programme ne contient aucun jour.</p>
      )}
    </Card>
  );
}

function TemplatePickerSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const templates = useTemplates();
  const { start, pendingKey } = useHubStart();
  return (
    <BottomSheet open={open} onClose={onClose} title="Depuis un modèle">
      {templates.isPending ? (
        <LoadingBlock />
      ) : templates.isError ? (
        <ErrorState error={templates.error} onRetry={() => void templates.refetch()} />
      ) : templates.data.length === 0 ? (
        <EmptyState
          title="Aucun modèle"
          description="Créez un modèle pour démarrer vos séances habituelles en un geste."
          action={
            <LinkButton to="/entrainement/modeles/nouveau" variant="primary" className="w-full">
              Créer un modèle
            </LinkButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2 pb-2">
          {templates.data.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                data-testid="training-template-option"
                disabled={pendingKey !== null}
                onClick={() => start({ kind: 'template', template: t })}
                className="flex min-h-[64px] w-full items-center gap-3 rounded-xl border border-border/60 bg-surface2 px-4 py-2 text-left active:bg-border disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{t.name}</span>
                  <span className="text-sm text-muted">
                    {t.exercises.length} exercice{t.exercises.length > 1 ? 's' : ''}
                  </span>
                </span>
                <IconChevronRight size={20} className="text-muted" />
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
  const locations = useGymLocations();
  const loc = defaultLocation(locations.data);
  const count = loc?.equipment.length ?? 0;
  return (
    <Link
      to="/profil/materiel"
      data-testid="training-gear"
      className="flex min-h-[72px] items-center gap-3 rounded-2xl border border-border/60 bg-surface px-4 py-3 active:bg-surface2"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Mon matériel</span>
        <span className="block truncate text-sm text-muted">
          {locations.isPending
            ? 'Chargement…'
            : locations.isError
              ? 'Indisponible pour le moment'
              : loc
                ? count > 0
                  ? `${loc.name} · ${count} équipement${count > 1 ? 's' : ''}`
                  : `${loc.name} · non configuré : charges standard`
                : 'À configurer'}
        </span>
      </span>
      <span className="text-sm font-semibold text-accent">{count > 0 ? 'Modifier' : 'Configurer'}</span>
      <IconChevronRight size={20} className="shrink-0 text-muted" />
    </Link>
  );
}

/** « Je fais ma séance » : séance libre, depuis un modèle, ou jour du programme actif. */
function OwnSessionSheet({ open, onClose, onTemplates, program }: { open: boolean; onClose: () => void; onTemplates: () => void; program: Program | null }) {
  const { start, pendingKey } = useHubStart();
  const index = program && program.days.length ? program.next_day_index % program.days.length : 0;
  const day = program?.days[index];
  return (
    <BottomSheet open={open} onClose={onClose} title="Je fais ma séance">
      <div className="flex flex-col gap-2 pb-2">
        <p className="text-sm text-muted">Le coach suggère la charge et les répétitions de chaque exercice ajouté.</p>
        <Button
          variant="secondary"
          size="lg"
          block
          icon={<IconPlus size={20} />}
          loading={pendingKey === 'empty'}
          onClick={() => start({ kind: 'empty' })}
          data-testid="training-start-empty"
        >
          Séance libre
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
          Depuis un modèle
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
          <span className="block truncate text-sm text-muted">{description}</span>
        </span>
        <IconChevronRight size={20} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

/** `/entrainement` : hub (reprise, programme actif, démarrage libre / modèle, accès aux sections). */
export function TrainingPage() {
  const programs = usePrograms();
  const active = programs.data?.find((p) => p.active) ?? null;
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [ownOpen, setOwnOpen] = useState(false);

  return (
    <>
      <PageHeader title="Entraînement" />
      <div className="flex flex-col gap-4 pb-4">
        <ActiveWorkoutCard />

        <div className="flex flex-col gap-3">
          <LinkButton to="/entrainement/coach" variant="primary" className="min-h-[72px] w-full text-lg" data-testid="coach-propose">
            <IconSparkle size={24} />
            Le coach me propose une séance
          </LinkButton>
          <Button variant="secondary" size="lg" block className="min-h-[72px]" icon={<IconTraining size={24} />} onClick={() => setOwnOpen(true)} data-testid="coach-own-session">
            Je fais ma séance
          </Button>
        </div>

        <GearCard />

        {programs.isPending ? (
          <LoadingBlock />
        ) : programs.isError ? (
          <Card>
            <ErrorState error={programs.error} onRetry={() => void programs.refetch()} title="Programmes indisponibles" />
          </Card>
        ) : active ? (
          <ActiveProgramCard program={active} />
        ) : (
          <Card>
            <p className="font-semibold">Aucun programme actif</p>
            <p className="mb-3 text-sm text-muted">Choisissez un programme tout fait ou générez-en un avec l’IA.</p>
            <LinkButton to="/entrainement/programmes" className="w-full">
              Choisir un programme
            </LinkButton>
          </Card>
        )}

        <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-surface">
          <NavRow
            to="/entrainement/programmes"
            title="Programmes"
            description="Tout faits, générés par l’IA ou personnels"
            icon={<IconTraining size={20} />}
            testId="training-nav-programs"
          />
          <NavRow
            to="/entrainement/modeles"
            title="Mes modèles"
            description="Vos séances types"
            icon={<IconPlus size={20} />}
            testId="training-nav-templates"
          />
          <NavRow
            to="/entrainement/exercices"
            title="Exercices"
            description="Bibliothèque, consignes et progression"
            icon={<IconProgress size={20} />}
            testId="training-nav-exercises"
          />
          <NavRow
            to="/entrainement/historique"
            title="Historique"
            description="Séances terminées"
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
