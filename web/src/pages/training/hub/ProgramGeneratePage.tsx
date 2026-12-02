import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Program, ProgramDraft, ProgramGenerateRequest } from '@shared/types';
import { errorMessage } from '../../../api/client';
import { useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '../../../api/hooks';
import { AiRemainingNote, AiUnavailablePanel, useAiFeature, type AiAlternative } from '../../../components/AiFeature';
import { aiQuotaErrorMessage } from '../../../lib/ai';
import { useActivateProgram, useGenerateProgram, useSaveProgram } from '../../../api/training';
import { BottomSheet, Button, Card, EmptyState, NumberField, PageHeader, Spinner, useToast } from '../../../components';
import { IconPlus, IconSparkle, IconTraining } from '../../../components/icons';
import { useOnlineStatus } from '../../../lib/useOnlineStatus';
import {
  aiErrorMessage,
  EQUIPMENT_LABELS,
  EQUIPMENTS,
  GOAL_LABELS,
  GOALS,
  LEVEL_LABELS,
  LEVELS,
} from './labels';
import { cleanProgram, ProgramEditor, validateProgram } from './ProgramEditor';
import { ChipGroup, LinkButton, LoadingBlock, STICKY_BOTTOM, TextArea } from './ui';

const DEFAULT_REQUEST: ProgramGenerateRequest = {
  days_per_week: 3,
  session_minutes: 60,
  level: 'beginner',
  goal: 'hypertrophy',
  equipment: 'full_gym',
  notes: '',
};

/** Vérifie le formulaire de génération, null si valide. */
export function validateGenerateRequest(r: ProgramGenerateRequest): string | null {
  if (!Number.isInteger(r.days_per_week) || r.days_per_week < 2 || r.days_per_week > 6)
    return 'Séances par semaine : entre 2 et 6.';
  if (!Number.isInteger(r.session_minutes) || r.session_minutes < 30 || r.session_minutes > 120)
    return 'Durée d’une séance : entre 30 et 120 minutes.';
  if ((r.notes ?? '').length > 1000) return 'Remarques : 1000 caractères au maximum.';
  return null;
}

/** Alternatives sans IA à la génération de programme. */
export const PROGRAM_ALTERNATIVES: AiAlternative[] = [
  { kind: 'builtin', label: 'Voir les programmes tout faits', icon: <IconTraining size={20} />, to: '/entrainement/programmes' },
  { kind: 'custom', label: 'Créer mon programme', icon: <IconPlus size={20} />, to: '/entrainement/programmes/nouveau' },
];

/** `/entrainement/programmes/generer` : formulaire → génération IA → brouillon éditable → enregistrement → activation. */
export function ProgramGeneratePage() {
  const ai = useAiFeature('program');
  const qc = useQueryClient();
  const online = useOnlineStatus();
  const generate = useGenerateProgram();
  const save = useSaveProgram();
  const activate = useActivateProgram();
  const toast = useToast();
  const navigate = useNavigate();
  const [request, setRequest] = useState<ProgramGenerateRequest>(DEFAULT_REQUEST);
  const [formError, setFormError] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProgramDraft | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Program | null>(null);

  const set = (patch: Partial<ProgramGenerateRequest>) => setRequest((r) => ({ ...r, ...patch }));

  if (ai.visibility === 'loading') {
    return (
      <>
        <PageHeader title="Programme IA" back />
        <LoadingBlock />
      </>
    );
  }
  // Résultat déjà obtenu : on laisse relire/enregistrer le brouillon même si le quota vient d'être atteint.
  if (!draft && !generate.isPending && ai.visibility === 'hidden') {
    return (
      <>
        <PageHeader title="Programme IA" back />
        <EmptyState
          icon={<IconSparkle />}
          title="Assistant indisponible"
          description="Choisissez un programme tout fait ou créez le vôtre : tout fonctionne sans assistant."
          action={
            <div className="flex flex-col gap-2">
              {PROGRAM_ALTERNATIVES.map((a) => (
                <LinkButton key={a.kind} to={a.to ?? '/'} data-testid={`ai-alternative-${a.kind}`}>
                  {a.icon}
                  {a.label}
                </LinkButton>
              ))}
            </div>
          }
        />
      </>
    );
  }
  if (!draft && !generate.isPending && ai.visibility === 'unavailable') {
    return (
      <>
        <PageHeader title="Programme IA" back />
        <AiUnavailablePanel state={ai} alternatives={PROGRAM_ALTERNATIVES} intro="Vous pouvez aussi :" />
      </>
    );
  }

  const submit = () => {
    const err = validateGenerateRequest(request);
    setFormError(err);
    if (err) return;
    const notes = request.notes?.trim();
    generate.mutate(
      { ...request, notes: notes ? notes : undefined },
      {
        onSuccess: (d) => {
          setDraft(d);
          window.scrollTo({ top: 0 });
        },
        onSettled: () => void qc.invalidateQueries({ queryKey: queryKeys.me }),
      },
    );
  };

  const saveDraft = () => {
    if (!draft) return;
    const err = validateProgram(draft);
    setSaveError(err);
    if (err) return;
    save.mutate(
      { input: cleanProgram(draft) },
      {
        onSuccess: (p) => setSaved(p),
        onError: (e) => setSaveError(errorMessage(e)),
      },
    );
  };

  const goToSaved = () => {
    if (saved) navigate(`/entrainement/programmes/${saved.id}`, { replace: true });
  };

  // ── Génération en cours ──
  if (generate.isPending) {
    return (
      <>
        <PageHeader title="Programme IA" back />
        <div className="flex flex-col items-center gap-4 px-6 py-16 text-center" role="status" aria-live="polite" data-testid="gen-loading">
          <span className="text-accent">
            <Spinner size={48} label="Génération en cours" />
          </span>
          <h2 className="text-lg font-semibold">Création de votre programme…</h2>
          <p className="max-w-xs text-sm text-muted">
            L’IA compose les séances selon vos critères. Cela peut prendre 30 à 60 secondes : gardez l’application ouverte.
          </p>
        </div>
      </>
    );
  }

  // ── Brouillon à relire ──
  if (draft) {
    return (
      <>
        <PageHeader title="Brouillon IA" subtitle="Relisez et ajustez avant d’enregistrer" back />
        <div className="flex flex-col gap-4 pb-4">
          {draft.rationale && (
            <Card title="Pourquoi ce programme" data-testid="gen-rationale">
              <p className="whitespace-pre-line text-sm text-muted">{draft.rationale}</p>
            </Card>
          )}
          <ProgramEditor value={draft} onChange={setDraft} />
          {saveError && (
            <p role="alert" className="text-sm text-danger">
              {saveError}
            </p>
          )}
          <Button variant="ghost" block onClick={() => setDraft(null)}>
            Recommencer la génération
          </Button>
          <Button
            size="lg"
            block
            loading={save.isPending}
            onClick={saveDraft}
            data-testid="program-save"
            className="sticky z-10 shadow-lg shadow-black/40"
            style={STICKY_BOTTOM}
          >
            Enregistrer le programme
          </Button>
        </div>
        <BottomSheet
          open={saved !== null}
          onClose={goToSaved}
          title="Programme enregistré"
          footer={
            <div className="flex flex-col gap-3 pb-3">
              <Button
                size="lg"
                block
                loading={activate.isPending}
                data-testid="program-activate"
                onClick={() =>
                  saved &&
                  activate.mutate(saved.id, {
                    onSuccess: () => {
                      toast.show('Programme activé.', { variant: 'success' });
                      goToSaved();
                    },
                    onError: (e) => toast.show(errorMessage(e), { variant: 'error' }),
                  })
                }
              >
                Activer maintenant
              </Button>
              <Button variant="secondary" block onClick={goToSaved}>
                Plus tard
              </Button>
            </div>
          }
        >
          <p className="text-muted">Voulez-vous en faire votre programme actif ? Le prochain jour apparaîtra sur l’écran Entraînement.</p>
        </BottomSheet>
      </>
    );
  }

  // ── Formulaire ──
  return (
    <>
      <PageHeader title="Programme IA" back />
      <div className="flex flex-col gap-4 pb-4">
        <Card className="flex flex-col gap-4">
          <NumberField
            label="Séances par semaine"
            hint="Entre 2 et 6"
            integer
            value={request.days_per_week}
            onChange={(v) => set({ days_per_week: v ?? 0 })}
            data-testid="gen-days"
          />
          <NumberField
            label="Durée d’une séance"
            hint="Entre 30 et 120 minutes"
            integer
            unit="min"
            value={request.session_minutes}
            onChange={(v) => set({ session_minutes: v ?? 0 })}
            data-testid="gen-minutes"
          />
          <ChipGroup
            label="Niveau"
            options={LEVELS.map((l) => ({ value: l, label: LEVEL_LABELS[l] }))}
            value={request.level}
            onToggle={(level) => set({ level })}
            testIdPrefix="gen-level"
          />
          <ChipGroup
            label="Objectif"
            options={GOALS.map((g) => ({ value: g, label: GOAL_LABELS[g] }))}
            value={request.goal}
            onToggle={(goal) => set({ goal })}
            testIdPrefix="gen-goal"
          />
          <ChipGroup
            label="Matériel"
            options={EQUIPMENTS.map((e) => ({ value: e, label: EQUIPMENT_LABELS[e] }))}
            value={request.equipment}
            onToggle={(equipment) => set({ equipment })}
            testIdPrefix="gen-equipment"
          />
          <TextArea
            label="Remarques (facultatif)"
            placeholder="Blessures, exercices à éviter, préférences…"
            maxLength={1000}
            value={request.notes ?? ''}
            onChange={(e) => set({ notes: e.target.value })}
            data-testid="gen-notes"
          />
        </Card>
        {(formError || generate.isError) && (
          <p role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger" data-testid="gen-error">
            {formError ?? aiQuotaErrorMessage(generate.error, 'program', ai.status) ?? aiErrorMessage(generate.error)}
          </p>
        )}
        {!online && <p className="text-sm text-muted">Hors ligne : la génération nécessite une connexion.</p>}
        <AiRemainingNote state={ai} />
        <Button
          size="lg"
          block
          icon={<IconSparkle size={22} />}
          disabled={!online}
          onClick={submit}
          data-testid="gen-submit"
          className="sticky z-10 shadow-lg shadow-black/40"
          style={STICKY_BOTTOM}
        >
          Générer le programme
        </Button>
      </div>
    </>
  );
}
