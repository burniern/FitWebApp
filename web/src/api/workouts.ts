/**
 * Séances d'entraînement — démarrage et hooks associés.
 *
 * ─── Démarrer une séance depuis n'importe quel écran ───
 *
 *   const { start, starting } = useStartWorkout();
 *   await start({
 *     name: 'Jour A — Haut du corps',
 *     template: day.exercises,          // TemplateExercise[] (facultatif : séance vide si absent)
 *     exercises: summaries,             // ExerciseSummary[] (facultatif : noms/images connus, évite des requêtes)
 *     program_id: program.id,           // facultatif
 *     program_day_index: index,         // facultatif
 *     template_id: template.id,         // facultatif
 *   }); // → Promise<'started' | 'resumed' | 'cancelled'>
 *
 * `start` crée la séance localement (UUID client, séries pré-remplies depuis le modèle et `GET /api/exercises/:id/last`,
 * non validées), l'enregistre dans IndexedDB, lance la synchro et navigue vers `/entrainement/seance`.
 * S'il existe déjà une séance active (locale ou serveur), une feuille propose de la reprendre
 * (→ 'resumed'), de l'abandonner pour démarrer la nouvelle (→ 'started') ou d'annuler (→ 'cancelled').
 * Nécessite `<WorkoutRuntime />` monté dans l'arbre (fait dans App.tsx).
 */
import { useCallback, useState, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router-dom';
import type {
  CoachSuggestion,
  Exercise,
  ExerciseGroup,
  ExerciseSummary,
  GymLocation,
  LastPerformance,
  TemplateExercise,
  Workout,
  WorkoutUpsert,
} from '@shared/types';
import i18n from '../i18n';
import { api } from './client';
import { fetchGearSafe, fetchLastCached, fetchSuggestions } from './coach';
import { applySuggestion, defaultLocation } from '../lib/coach';
import { buildSetsFromTemplate, newId, normalizeSets, tidyWorkout, type LastMap, type PlanEntry } from '../lib/workoutLogic';
import { workoutStore, type ActiveSession, type ExerciseInfo } from '../lib/workoutStore';

export const SESSION_PATH = '/entrainement/seance';
export const summaryPath = (id: string) => `/entrainement/seance/${id}/resume`;

export interface StartWorkoutOptions {
  name: string;
  /** Exercices du modèle / jour de programme (séance vide si absent ou vide). */
  template?: TemplateExercise[];
  /** Phase 20 : supersets / circuits du modèle / jour de programme. */
  groups?: ExerciseGroup[];
  /** Informations connues sur les exercices (nom, images) — sinon récupérées via l'API. */
  exercises?: Array<ExerciseSummary | Exercise>;
  template_id?: number | null;
  program_id?: number | null;
  program_day_index?: number | null;
  /** Phase 11 : lieu de la séance (défaut : lieu par défaut). */
  location_id?: number | null;
  /**
   * Phase 11 : séance déjà préparée (« Le coach me propose une séance ») envoyée telle quelle (identifiant, séries
   * cibles, lieu) ; `template` est alors ignoré.
   */
  workout?: WorkoutUpsert;
  /** Suggestions déjà connues (séance proposée). */
  coach?: Record<string, CoachSuggestion>;
  /** Consignes par exercice (séance proposée : fourchette et repos). */
  plan?: Record<string, PlanEntry>;
  /** false : pas de suggestions du coach (défaut : true). */
  suggestions?: boolean;
}

export type StartWorkoutResult = 'started' | 'resumed' | 'cancelled';

export const toExerciseInfo = (e: ExerciseSummary | Exercise): ExerciseInfo => ({
  id: e.id,
  name: e.name,
  images: e.images,
  primary_muscles: e.primary_muscles,
  equipment: e.equipment,
  ...(e.measure ? { measure: e.measure } : {}),
  ...(e.loadable === false ? { loadable: false } : {}),
});

/** Dernière performance d'un exercice (null si jamais fait ou hors ligne). */
export async function fetchLast(exerciseId: string): Promise<LastPerformance | null> {
  return fetchLastCached(exerciseId);
}

async function fetchInfo(exerciseId: string): Promise<ExerciseInfo | null> {
  try {
    return toExerciseInfo(await api<Exercise>('GET', `/api/exercises/${encodeURIComponent(exerciseId)}`));
  } catch {
    return null;
  }
}

/**
 * Construit la séance locale (pré-remplissage modèle + dernière fois + suggestions du coach). Fonctionne hors ligne :
 * matériel et dernières performances en cache, suggestions calculées localement.
 */
export async function prepareSession(
  opts: StartWorkoutOptions,
  now: Date = new Date(),
): Promise<Omit<ActiveSession, 'synced_at'>> {
  const template = opts.workout ? [] : (opts.template ?? []).filter((e) => e.exercise_id);
  const ids = opts.workout
    ? [...new Set(opts.workout.sets.map((s) => s.exercise_id))]
    : [...new Set(template.map((e) => e.exercise_id))];
  const exercises: Record<string, ExerciseInfo> = {};
  for (const e of opts.exercises ?? []) exercises[e.id] = toExerciseInfo(e);
  const missing = ids.filter((id) => !exercises[id]);
  const wantCoach = opts.suggestions !== false;
  const [lasts, infos, gear] = await Promise.all([
    Promise.all(ids.map(fetchLast)),
    Promise.all(missing.map(fetchInfo)),
    wantCoach ? fetchGearSafe() : Promise.resolve<GymLocation[] | null>(null),
  ]);
  const last: LastMap = {};
  ids.forEach((id, i) => (last[id] = lasts[i] ?? null));
  infos.forEach((info) => {
    if (info) exercises[info.id] = info;
  });
  const plan: Record<string, PlanEntry> = { ...(opts.plan ?? {}) };
  for (const e of template) {
    if (!plan[e.exercise_id]) plan[e.exercise_id] = { reps: e.reps, rest_s: e.rest_s, ...(e.notes ? { notes: e.notes } : {}) };
  }
  const wantedLocation = opts.workout?.location_id ?? opts.location_id ?? null;
  const location = wantedLocation !== null ? (gear?.find((l) => l.id === wantedLocation) ?? null) : defaultLocation(gear);
  const locationId = wantedLocation ?? location?.id ?? null;
  const iso = now.toISOString();
  let sets = opts.workout ? normalizeSets(opts.workout.sets) : buildSetsFromTemplate(template, last);
  const coach: Record<string, CoachSuggestion> = { ...(opts.coach ?? {}) };

  if (wantCoach && !opts.workout && template.length > 0) {
    const { suggestions } = await fetchSuggestions({
      exercises: template.map((e) => ({
        id: e.exercise_id,
        catalog_equipment: exercises[e.exercise_id] ? exercises[e.exercise_id]!.equipment : undefined,
        last: last[e.exercise_id] ?? null,
        reps_text: e.reps,
        work_sets: e.sets,
        measure: exercises[e.exercise_id]?.measure,
        loadable: exercises[e.exercise_id]?.loadable,
      })),
      location_id: locationId,
      template_id: opts.template_id ?? null,
      program_id: opts.program_id ?? null,
      day_index: opts.program_day_index ?? null,
      gear,
    });
    suggestions.forEach((sg, order) => {
      sets = applySuggestion(sets, order, sg);
      if (!coach[sg.exercise_id]) coach[sg.exercise_id] = sg;
    });
  }

  // Phase 20 : groupes du modèle (ou de la séance préparée), réparés si besoin.
  const grouped = tidyWorkout(sets, opts.workout ? opts.workout.groups : opts.groups);
  sets = grouped.sets;
  const workout: Workout = {
    id: opts.workout?.id ?? newId(),
    name: (opts.workout?.name ?? opts.name).trim() || i18n.t('training:session.defaultName'),
    status: 'active',
    started_at: iso,
    ended_at: null,
    template_id: opts.workout?.template_id ?? opts.template_id ?? null,
    program_id: opts.workout?.program_id ?? opts.program_id ?? null,
    program_day_index: opts.workout?.program_day_index ?? opts.program_day_index ?? null,
    notes: opts.workout?.notes ?? null,
    location_id: locationId,
    sets,
    ...(grouped.groups.length ? { groups: grouped.groups } : {}),
    updated_at: iso,
  };
  return {
    workout,
    exercises,
    last,
    plan,
    ...(Object.keys(coach).length ? { coach } : {}),
    ...(location ? { gear: location.equipment } : {}),
  };
}

// ───────────── Feuille « séance déjà en cours » ─────────────

export type ResumeChoice = 'resume' | 'replace' | 'cancel';

interface ResumePrompt {
  name: string;
  startedAt: string;
  resolve: (choice: ResumeChoice) => void;
}

let prompt: ResumePrompt | null = null;
const promptListeners = new Set<() => void>();
const setPrompt = (p: ResumePrompt | null) => {
  prompt = p;
  promptListeners.forEach((l) => l());
};

/** État de la feuille de reprise (affichée par `<WorkoutRuntime />`). */
export function useResumePrompt(): { prompt: ResumePrompt | null; answer: (c: ResumeChoice) => void } {
  const p = useSyncExternalStore(
    (l) => {
      promptListeners.add(l);
      return () => promptListeners.delete(l);
    },
    () => prompt,
    () => prompt,
  );
  return {
    prompt: p,
    answer: (c) => {
      const cur = prompt;
      setPrompt(null);
      cur?.resolve(c);
    },
  };
}

function askResume(active: ActiveSession): Promise<ResumeChoice> {
  return new Promise((resolve) => {
    prompt?.resolve('cancel');
    setPrompt({ name: active.workout.name, startedAt: active.workout.started_at, resolve });
  });
}

/** Séance active : locale, sinon serveur (adoptée localement). */
async function findActive(): Promise<ActiveSession | null> {
  await workoutStore.init();
  const local = workoutStore.getSnapshot().active;
  if (local) return local;
  try {
    const server = await api<Workout | null>('GET', '/api/workouts/active');
    if (server && server.status === 'active') {
      workoutStore.adoptRemote(server);
      return workoutStore.getSnapshot().active;
    }
  } catch {
    /* hors ligne : pas de vérification serveur */
  }
  return null;
}

/** Démarre une séance (voir l'en-tête du fichier pour la signature et le comportement). */
export function useStartWorkout(): {
  start: (opts: StartWorkoutOptions) => Promise<StartWorkoutResult>;
  starting: boolean;
} {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);

  const start = useCallback(
    async (opts: StartWorkoutOptions): Promise<StartWorkoutResult> => {
      setStarting(true);
      try {
        const existing = await findActive();
        if (existing) {
          const choice = await askResume(existing);
          if (choice === 'cancel') return 'cancelled';
          if (choice === 'resume') {
            navigate(SESSION_PATH);
            return 'resumed';
          }
          await workoutStore.discard();
        }
        const session = await prepareSession(opts);
        workoutStore.begin(session);
        navigate(SESSION_PATH);
        return 'started';
      } finally {
        setStarting(false);
      }
    },
    [navigate],
  );

  return { start, starting };
}
